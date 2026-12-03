#include "ECUService_E78.h"
#include "ECUService_E38.h"
#include "ECUService_E92.h"
#include "WebCommunicationService.h"
#include "UDS.h"
#include <emscripten/bind.h>
#include <emscripten.h>
#include <algorithm>
#include <memory>

using namespace EmbeddedIOServices;
using namespace emscripten;

namespace {
val Bytes(const uint8_t *data, size_t length)
{
    return val(typed_memory_view(length, data)).call<val>("slice");
}

val Response(const UDSResponse &response)
{
    val result = val::object();
    result.set("status", static_cast<int>(response.status));
    result.set("code", response.negativeResponseCode);
    result.set("payload", Bytes(response.payload.data(), response.payload.size()));
    return result;
}

std::unique_ptr<IECUService> CreateECUService(int type, ICommunicationService *service)
{
    const auto delay = [](uint32_t ms) { emscripten_sleep(ms); };
    switch(type) {
        case 1: return std::make_unique<ECUService_E38>(service, delay);
        case 2: return std::make_unique<ECUService_E78>(service, delay);
        case 3: return std::make_unique<ECUService_E92>(service, delay);
        default: return std::make_unique<ECUService_GMCAN>(service, delay);
    }
}

// Browser adaptation is shared by every IECUService implementation.
class WebECUService
{
    std::unique_ptr<IECUService> _ecu;
    ICommunicationService *_service;
    UDS _uds;
    UDS _transfer;
public:
    WebECUService(int type, ICommunicationService *service, uint32_t timeout, uint32_t transferTimeout, uint32_t pendingTimeout)
        : _ecu(CreateECUService(type, service)), _service(service),
          _uds(service, [](uint32_t ms) { emscripten_sleep(ms); }, timeout, pendingTimeout),
          _transfer(service, [](uint32_t ms) { emscripten_sleep(ms); }, transferTimeout, pendingTimeout) {}

    int Connect() { return _ecu->Connect(); }
    int Disconnect() { return _ecu->Disconnect(); }
    int SuppressBroadcastMessages(bool suppress) { return _ecu->SuppressBroadcastMessages(suppress); }
    val QueryInformation()
    {
        ECUInformation info{};
        val result = val::object();
        result.set("errorCode", static_cast<int>(_ecu->QueryInformation(&info)));
        result.set("ECUVin", Bytes(info.ECUVin, sizeof(info.ECUVin)));
        return result;
    }
    int IncreaseCommunicationSpeed() { return _ecu->IncreaseCommunicationSpeed(); }
    int DecreaseCommunicationSpeed() { return _ecu->DecreaseCommunicationSpeed(); }
    int UnlockECU() { return _ecu->UnlockECU(); }
    int EnableProgrammingMode() { return _ecu->EnableProgrammingMode(); }
    int ExecuteMemory(uint32_t address) { return _ecu->ExecuteMemory(address); }
    int ResetECU() { return _ecu->ResetECU(); }
    val ReadMemory(uint32_t address, uint32_t length)
    {
        std::vector<uint8_t> bytes(length);
        val result = val::object();
        result.set("errorCode", static_cast<int>(_ecu->ReadMemory(address, bytes.data(), length)));
        result.set("bytes", Bytes(bytes.data(), bytes.size()));
        return result;
    }
    val WriteMemoryBytes(uint32_t address, val input)
    {
        const auto bytes = convertJSArrayToNumberVector<uint8_t>(input);
        if(bytes.empty()) return val(static_cast<int>(_ecu->WriteMemory(address, bytes.data(), 0)));
        // Bound stock-loader bursts without changing the library's loader code.
        size_t end = bytes.size();
        ECUServiceErrorCode error = ECU_SERVICE_ERROR_NONE;
        while(end && error == ECU_SERVICE_ERROR_NONE) {
            const size_t offset = (end - 1) / 432U * 432U;
            error = _ecu->WriteMemory(address + offset, bytes.data() + offset, end - offset);
            end = offset;
        }
        return val(static_cast<int>(error));
    }
    val Request(uint8_t command, val input)
    {
        return Response(_uds.Request(command, convertJSArrayToNumberVector<uint8_t>(input)));
    }
    val GetFlashBlockMap()
    {
        std::vector<UDSFlashBlock> blocks;
        val result = Response(_uds.GetFlashBlockMap(blocks));
        val list = val::array();
        for(const auto &block : blocks) {
            val item = val::object();
            item.set("id", block.id); item.set("address", block.address); item.set("length", block.length);
            item.set("sha256", Bytes(block.sha256.data(), block.sha256.size()));
            list.call<void>("push", item);
        }
        result.set("blocks", list);
        return result;
    }
    val EraseFlashBlock(uint8_t id, uint32_t timeout)
    {
        // The library returns the queue acknowledgement. Also wait for the
        // kernel's streamed completion before starting this editor's download.
        int status = -1;
        const auto callback = _service->RegisterReceiveCallBack(
            [&](ICommunicationService*, const void *data, size_t length) -> size_t {
                const auto *bytes = static_cast<const uint8_t*>(data);
                if(length == 6 && bytes[0] == 0x71 && bytes[1] == 1 && bytes[2] == 0xFF && bytes[3] == 1 && bytes[4] == id)
                    status = bytes[5];
                return 0; // Let UDS consume its initial acknowledgement too.
            });
        UDSResponse response = _uds.QueueEraseFlashBlock(id);
        const double deadline = emscripten_get_now() + timeout;
        while(response.Ok() && status < 2 && emscripten_get_now() < deadline) emscripten_sleep(1);
        _service->UnRegisterReceiveCallBack(callback);
        if(response.Ok() && status < 2) response.status = UDSStatus::Timeout;
        else if(response.Ok() && status != 2) response = {UDSStatus::NegativeResponse, 0x72};
        return Response(response);
    }
    val RequestDownload(uint32_t address, uint32_t length)
    {
        val result = Response(_transfer.RequestDownload(address, length, 0));
        result.set("maximumBlockLength", _transfer.MaximumBlockLength());
        return result;
    }
    val TransferData(uint8_t sequence, val input)
    {
        const auto data = convertJSArrayToNumberVector<uint8_t>(input);
        auto response = _transfer.TransferData(sequence, data);
        if(response.Ok() && (response.payload.size() != 1 || response.payload[0] != sequence))
            response.status = UDSStatus::InvalidArgument;
        return Response(response);
    }
    val RequestTransferExit() { return Response(_transfer.RequestTransferExit()); }
};
}

// Embind's wrappers also wait on any suspended call. Receive must stay synchronous
// while the ECU call is sleeping, so ingress uses a plain exported C function.
extern "C" EMSCRIPTEN_KEEPALIVE size_t ECUReceive(uintptr_t service, const uint8_t *data, size_t length)
{
    return reinterpret_cast<ICommunicationService*>(service)->Receive(data, length);
}

EMSCRIPTEN_BINDINGS(ECUServices)
{
    class_<ICommunicationService>("ICommunicationService");
    class_<WebCommunicationService, base<ICommunicationService>>("WebCommunicationService").constructor<val>();
    function("CommunicationServiceAddress", +[](ICommunicationService *service) {
        return reinterpret_cast<uintptr_t>(service);
    }, allow_raw_pointers());
    class_<WebECUService>("ECUService")
        .constructor(+[](int type, ICommunicationService *service, uint32_t timeout, uint32_t transferTimeout, uint32_t pendingTimeout) {
            return new WebECUService(type, service, timeout, transferTimeout, pendingTimeout);
        }, allow_raw_pointers())
        .function("Connect", &WebECUService::Connect)
        .function("Disconnect", &WebECUService::Disconnect)
        .function("SuppressBroadcastMessages", &WebECUService::SuppressBroadcastMessages)
        .function("QueryInformation", &WebECUService::QueryInformation)
        .function("IncreaseCommunicationSpeed", &WebECUService::IncreaseCommunicationSpeed)
        .function("DecreaseCommunicationSpeed", &WebECUService::DecreaseCommunicationSpeed)
        .function("UnlockECU", &WebECUService::UnlockECU)
        .function("EnableProgrammingMode", &WebECUService::EnableProgrammingMode)
        .function("ReadMemory", &WebECUService::ReadMemory)
        .function("WriteMemory", &WebECUService::WriteMemoryBytes)
        .function("ExecuteMemory", &WebECUService::ExecuteMemory)
        .function("ResetECU", &WebECUService::ResetECU)
        .function("Request", &WebECUService::Request)
        .function("GetFlashBlockMap", &WebECUService::GetFlashBlockMap)
        .function("EraseFlashBlock", &WebECUService::EraseFlashBlock)
        .function("RequestDownload", &WebECUService::RequestDownload)
        .function("TransferData", &WebECUService::TransferData)
        .function("RequestTransferExit", &WebECUService::RequestTransferExit);
}
