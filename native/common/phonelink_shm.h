#pragma once

#include <stdint.h>

#define PHONELINK_SHM_MAGIC   0x504C5348u /* 'PLSH' */
#define PHONELINK_SHM_VERSION 1u
#define PHONELINK_MAX_WIDTH   2560u
#define PHONELINK_MAX_HEIGHT  1440u
#define PHONELINK_MAX_PIXELS  (PHONELINK_MAX_WIDTH * PHONELINK_MAX_HEIGHT * 4u)

#define PHONELINK_SHM_SCREEN       L"Local\\PhoneLink_Screen"
#define PHONELINK_SHM_CAMERA       L"Local\\PhoneLink_Camera"
#define PHONELINK_SHM_FRONT_CAMERA L"Local\\PhoneLink_FrontCamera"
#define PHONELINK_SHM_REAR_CAMERA  L"Local\\PhoneLink_RearCamera"

#define PHONELINK_PIPE_NAME        L"\\\\.\\pipe\\PhoneLinkFramePipe"

#pragma pack(push, 1)
typedef struct PhoneLinkShmHeader {
    uint32_t magic;
    uint32_t version;
    uint32_t width;
    uint32_t height;
    uint32_t stride;
    uint32_t fps_num;
    uint32_t fps_den;
    volatile uint64_t frame_seq; /* odd = write in progress, even = stable frame */
    uint64_t timestamp_ns;
    uint32_t active;             /* 1 = streaming, 0 = stopped */
    uint8_t  reserved[16];
} PhoneLinkShmHeader;
#pragma pack(pop)

#define PHONELINK_SHM_TOTAL_SIZE (sizeof(PhoneLinkShmHeader) + PHONELINK_MAX_PIXELS)

/* Pipe packet header for Electron -> phonelink-shm-bridge.exe */
#pragma pack(push, 1)
typedef struct PhoneLinkPipePacket {
    uint32_t magic;      /* PHONELINK_SHM_MAGIC */
    uint32_t channel;    /* 0 = screen, 1 = camera, 2 = front, 3 = rear */
    uint32_t width;
    uint32_t height;
    uint32_t fps;
    uint32_t format;     /* 0 = BGRA32, 1 = RGBA32 */
    uint32_t data_bytes; /* width * height * 4 */
} PhoneLinkPipePacket;
#pragma pack(pop)
