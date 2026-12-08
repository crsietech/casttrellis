#define WIN32_LEAN_AND_MEAN
#include <windows.h>
#include <process.h>
#include <stdlib.h>
#include <string.h>

#include "obs_minimal.h"
#include "../common/phonelink_shm.h"

static obs_module_t *g_obs_module = NULL;

__declspec(dllexport) void obs_module_set_pointer(obs_module_t *module) {
    g_obs_module = module;
}

__declspec(dllexport) uint32_t obs_module_ver(void) {
    return LIBOBS_API_VER;
}

typedef struct PhoneLinkSource {
    obs_source_t *source;
    const wchar_t *shm_name;
    HANDLE thread;
    volatile LONG running;
    uint32_t width;
    uint32_t height;
    uint8_t *local_buf;
    size_t local_buf_size;
} PhoneLinkSource;

static unsigned __stdcall reader_thread(void *arg) {
    PhoneLinkSource *ctx = (PhoneLinkSource *)arg;
    HANDLE hMap = NULL;
    const PhoneLinkShmHeader *hdr = NULL;
    uint64_t last_seq = 0;

    while (InterlockedCompareExchange(&ctx->running, 1, 1) == 1) {
        if (!hMap) {
            hMap = OpenFileMappingW(FILE_MAP_READ, FALSE, ctx->shm_name);
            if (hMap) {
                hdr = (const PhoneLinkShmHeader *)MapViewOfFile(
                    hMap, FILE_MAP_READ, 0, 0, PHONELINK_SHM_TOTAL_SIZE
                );
                if (!hdr) {
                    CloseHandle(hMap);
                    hMap = NULL;
                }
            }
            if (!hdr) {
                Sleep(100);
                continue;
            }
        }

        if (hdr->magic != PHONELINK_SHM_MAGIC || hdr->active == 0 || hdr->width == 0 || hdr->height == 0) {
            Sleep(30);
            continue;
        }

        uint64_t seq1 = hdr->frame_seq;
        if ((seq1 & 1ULL) != 0 || seq1 == last_seq) {
            Sleep(4);
            continue;
        }

        uint32_t w = hdr->width;
        uint32_t h = hdr->height;
        uint32_t stride = hdr->stride;
        uint64_t ts = hdr->timestamp_ns;

        if (w > PHONELINK_MAX_WIDTH || h > PHONELINK_MAX_HEIGHT || stride < w * 4) {
            Sleep(10);
            continue;
        }

        size_t needed = (size_t)stride * (size_t)h;
        if (needed > ctx->local_buf_size) {
            uint8_t *nb = (uint8_t *)realloc(ctx->local_buf, needed);
            if (!nb) {
                Sleep(20);
                continue;
            }
            ctx->local_buf = nb;
            ctx->local_buf_size = needed;
        }

        const uint8_t *src_pixels = (const uint8_t *)hdr + sizeof(PhoneLinkShmHeader);
        memcpy(ctx->local_buf, src_pixels, needed);

        MemoryBarrier();
        uint64_t seq2 = hdr->frame_seq;
        if (seq1 != seq2) {
            /* Writer updated mid-copy; retry next tick */
            continue;
        }

        last_seq = seq2;
        if (ctx->width != w || ctx->height != h) {
            blog(LOG_INFO, "[PhoneLink] Receiving frames: %ux%u", w, h);
        }
        ctx->width = w;
        ctx->height = h;

        struct obs_source_frame frame;
        memset(&frame, 0, sizeof(frame));
        frame.data[0] = ctx->local_buf;
        frame.linesize[0] = stride;
        frame.width = w;
        frame.height = h;
        frame.timestamp = os_gettime_ns();
        frame.format = VIDEO_FORMAT_BGRA;
        frame.full_range = true;

        obs_source_output_video(ctx->source, &frame);
    }

    if (hdr) UnmapViewOfFile(hdr);
    if (hMap) CloseHandle(hMap);
    return 0;
}

static void *create_source_common(obs_source_t *source, const wchar_t *shm_name) {
    PhoneLinkSource *ctx = (PhoneLinkSource *)calloc(1, sizeof(PhoneLinkSource));
    if (!ctx) return NULL;
    ctx->source = source;
    ctx->shm_name = shm_name;
    ctx->running = 1;
    ctx->thread = (HANDLE)_beginthreadex(NULL, 0, reader_thread, ctx, 0, NULL);
    return ctx;
}

static void destroy_source(void *data) {
    PhoneLinkSource *ctx = (PhoneLinkSource *)data;
    if (!ctx) return;
    InterlockedExchange(&ctx->running, 0);
    if (ctx->thread) {
        WaitForSingleObject(ctx->thread, 2000);
        CloseHandle(ctx->thread);
    }
    free(ctx->local_buf);
    free(ctx);
}

static uint32_t get_width(void *data) {
    PhoneLinkSource *ctx = (PhoneLinkSource *)data;
    return ctx ? ctx->width : 0;
}

static uint32_t get_height(void *data) {
    PhoneLinkSource *ctx = (PhoneLinkSource *)data;
    return ctx ? ctx->height : 0;
}

/* 1. PhoneLink Screen */
static const char *screen_get_name(void *td) { (void)td; return "PhoneLink Screen"; }
static void *screen_create(obs_data_t *s, obs_source_t *src) { (void)s; return create_source_common(src, PHONELINK_SHM_SCREEN); }

/* 2. PhoneLink Camera */
static const char *camera_get_name(void *td) { (void)td; return "PhoneLink Camera"; }
static void *camera_create(obs_data_t *s, obs_source_t *src) { (void)s; return create_source_common(src, PHONELINK_SHM_CAMERA); }

/* 3. PhoneLink Front Camera */
static const char *front_get_name(void *td) { (void)td; return "PhoneLink Front Camera"; }
static void *front_create(obs_data_t *s, obs_source_t *src) { (void)s; return create_source_common(src, PHONELINK_SHM_FRONT_CAMERA); }

/* 4. PhoneLink Rear Camera */
static const char *rear_get_name(void *td) { (void)td; return "PhoneLink Rear Camera"; }
static void *rear_create(obs_data_t *s, obs_source_t *src) { (void)s; return create_source_common(src, PHONELINK_SHM_REAR_CAMERA); }

static void register_one(
    const char *id,
    const char *(*get_name_fn)(void *),
    void *(*create_fn)(obs_data_t *, obs_source_t *)
) {
    struct obs_source_info info;
    memset(&info, 0, sizeof(info));
    info.id = id;
    info.type = OBS_SOURCE_TYPE_INPUT;
    info.output_flags = OBS_SOURCE_ASYNC_VIDEO | OBS_SOURCE_DO_NOT_DUPLICATE;
    info.get_name = get_name_fn;
    info.create = create_fn;
    info.destroy = destroy_source;
    info.get_width = get_width;
    info.get_height = get_height;
    obs_register_source_s(&info, sizeof(info));
}

__declspec(dllexport) bool obs_module_load(void) {
    register_one("phonelink_screen", screen_get_name, screen_create);
    register_one("phonelink_camera", camera_get_name, camera_create);
    register_one("phonelink_front_camera", front_get_name, front_create);
    register_one("phonelink_rear_camera", rear_get_name, rear_create);
    blog(LOG_INFO, "[PhoneLink] Native OBS plugin loaded (4 sources registered)");
    return true;
}

__declspec(dllexport) void obs_module_unload(void) {
}
