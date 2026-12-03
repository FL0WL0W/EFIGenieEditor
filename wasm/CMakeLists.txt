cmake_minimum_required(VERSION 3.30)
project(EFIGenieEditorWebAssembly LANGUAGES C CXX)

if(NOT EMSCRIPTEN)
    message(FATAL_ERROR "Configure with the Emscripten CMake toolchain")
endif()

set(CMAKE_CXX_STANDARD 17)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(EmbeddedIOServices_build_tests OFF CACHE BOOL "" FORCE)
set(LIBRARY_DIR "${CMAKE_CURRENT_SOURCE_DIR}/../libs/EmbeddedIOServices")
set(WEB_DIR "${LIBRARY_DIR}/HardwareAbstractions/Web")
add_subdirectory("${LIBRARY_DIR}" EmbeddedIOServices)
add_subdirectory("${WEB_DIR}" EmbeddedIOServicesWeb)

set(ECUService_build_tests OFF CACHE BOOL "" FORCE)
add_subdirectory("${CMAKE_CURRENT_SOURCE_DIR}/../libs/ECUService" ECUService)

add_executable(embedded-io CommunicationServiceBindings.cpp)
target_link_libraries(embedded-io PRIVATE EmbeddedIOServicesWeb)
target_link_options(embedded-io PRIVATE
    --bind --no-entry
    -sMODULARIZE=1 -sEXPORT_ES6=1
    -sENVIRONMENT=web,node
    -sALLOW_MEMORY_GROWTH=1 -sSTACK_SIZE=1048576
    -sFILESYSTEM=0)
set_target_properties(embedded-io PROPERTIES SUFFIX ".mjs")

# Keep Asyncify suspension isolated from synchronous CAN/ISO-TP Embind calls.
add_executable(ecu-service ECUServiceBindings.cpp)
target_link_libraries(ecu-service PRIVATE EmbeddedIOServicesWeb ECUService)
target_link_options(ecu-service PRIVATE
    --bind --no-entry
    -sMODULARIZE=1 -sEXPORT_ES6=1 -sENVIRONMENT=web,node
    -sALLOW_MEMORY_GROWTH=1 -sSTACK_SIZE=1048576 -sFILESYSTEM=0
    -sASYNCIFY=1 -sASYNCIFY_STACK_SIZE=1048576
    "-sEXPORTED_RUNTIME_METHODS=['HEAPU8']"
    "-sEXPORTED_FUNCTIONS=['_malloc','_free','_ECUReceive']")
set_target_properties(ecu-service PROPERTIES SUFFIX ".mjs")
