#include "CANService_SLCAN.h"
#include "CANService_GSUSB.h"
#include "WebUSBHostService.h"
#include "GSUSBBindings.h"
#include "WebCommunicationService.h"
#include "WebTimerService.h"
#include <emscripten/bind.h>

using namespace EmbeddedIOServices;
using namespace emscripten;

EMSCRIPTEN_BINDINGS(EmbeddedIO)
{
    class_<ICommunicationService>("ICommunicationService")
        .function("Ready", &ICommunicationService::Ready)
        .function("Send", optional_override([](ICommunicationService& service, val bytes) {
            const auto data = convertJSArrayToNumberVector<uint8_t>(bytes);
            service.Send(data.data(), data.size());
        }))
        .function("Receive", optional_override([](ICommunicationService& service, val bytes) {
            const auto data = convertJSArrayToNumberVector<uint8_t>(bytes);
            return service.Receive(data.data(), data.size());
        }))
        .function("RegisterReceiveCallBack", optional_override([](ICommunicationService& service, val callback) {
            return service.RegisterReceiveCallBack([callback](ICommunicationService*, const void *data, size_t length) {
                return callback(val(typed_memory_view(length, static_cast<const uint8_t*>(data)))).as<size_t>();
            });
        }))
        .function("UnRegisterReceiveCallBack", &ICommunicationService::UnRegisterReceiveCallBack);

    BindUSBHostServices();
    BindGSUSBServices();

    class_<WebCommunicationService, base<ICommunicationService>>("WebCommunicationService")
        .constructor<val>();

    class_<WebTimerService>("WebTimerService")
        .constructor<>()
        .function("GetTick", &WebTimerService::GetTick)
        .function("GetTicksPerSecond", &WebTimerService::GetTicksPerSecond);

    class_<ICANService>("ICANService")
        .function("Ready", &ICANService::Ready)
        .function("GetISOTPService", optional_override([](ICANService& service, uint32_t listenId,
            uint32_t transmitId, WebTimerService *timer) {
            return service.GetISOTPService({listenId & 0x1FFFFFFFU, 0}, {transmitId & 0x1FFFFFFFU, 0}, timer);
        }), allow_raw_pointers(), return_value_policy::reference());
    class_<CANService_SLCAN, base<ICANService>>("CANService_SLCAN")
        .constructor(+[](ICommunicationService *service) { return new CANService_SLCAN(service); }, allow_raw_pointers())
        .function("Initialize", &CANService_SLCAN::Initialize);
    class_<CANService_GSUSB, base<ICANService>>("CANService_GSUSB")
        .constructor(+[](ICommunicationService *service) { return new CANService_GSUSB(service); }, allow_raw_pointers());
}
