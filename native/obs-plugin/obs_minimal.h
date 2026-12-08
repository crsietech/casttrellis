#pragma once

#include <stdint.h>
#include <stdbool.h>
#include <stddef.h>

#ifdef __cplusplus
extern "C" {
#endif

#define LIBOBS_API_VER ((33u << 24) | (0u << 16) | 3u)
#define MAX_AV_PLANES 8

typedef struct obs_module obs_module_t;
typedef struct obs_source obs_source_t;
typedef struct obs_data obs_data_t;
typedef struct obs_properties obs_properties_t;

enum obs_source_type {
    OBS_SOURCE_TYPE_INPUT = 0,
    OBS_SOURCE_TYPE_FILTER = 1,
    OBS_SOURCE_TYPE_TRANSITION = 2,
    OBS_SOURCE_TYPE_SCENE = 3,
};

#define OBS_SOURCE_VIDEO            (1u << 0)
#define OBS_SOURCE_AUDIO            (1u << 1)
#define OBS_SOURCE_ASYNC            (1u << 2)
#define OBS_SOURCE_ASYNC_VIDEO      (OBS_SOURCE_ASYNC | OBS_SOURCE_VIDEO)
#define OBS_SOURCE_DO_NOT_DUPLICATE (1u << 5)

enum video_format {
    VIDEO_FORMAT_NONE = 0,
    VIDEO_FORMAT_I420 = 1,
    VIDEO_FORMAT_NV12 = 2,
    VIDEO_FORMAT_YVYU = 3,
    VIDEO_FORMAT_YUY2 = 4,
    VIDEO_FORMAT_UYVY = 5,
    VIDEO_FORMAT_RGBA = 6,
    VIDEO_FORMAT_BGRA = 7,
};

enum video_range_type {
    VIDEO_RANGE_DEFAULT = 0,
    VIDEO_RANGE_PARTIAL = 1,
    VIDEO_RANGE_FULL = 2,
};

struct obs_source_frame {
    uint8_t *data[MAX_AV_PLANES];
    uint32_t linesize[MAX_AV_PLANES];
    uint32_t width;
    uint32_t height;
    uint64_t timestamp;
    enum video_format format;
    float color_matrix[16];
    bool full_range;
    uint16_t max_luminance;
    float color_range_min[3];
    float color_range_max[3];
    bool flip;
    uint8_t flags;
    uint8_t trc;
};

struct obs_source_info {
    const char *id;
    enum obs_source_type type;
    uint32_t output_flags;

    const char *(*get_name)(void *type_data);
    void *(*create)(obs_data_t *settings, obs_source_t *source);
    void (*destroy)(void *data);
    uint32_t (*get_width)(void *data);
    uint32_t (*get_height)(void *data);

    void (*get_defaults)(obs_data_t *settings);
    obs_properties_t *(*get_properties)(void *data);
    void (*update)(void *data, obs_data_t *settings);
    void (*activate)(void *data);
    void (*deactivate)(void *data);
    void (*show)(void *data);
    void (*hide)(void *data);
    void (*video_tick)(void *data, float seconds);
    void (*video_render)(void *data, void *effect);
    struct obs_source_frame *(*filter_video)(void *data, struct obs_source_frame *frame);
    void *(*filter_audio)(void *data, void *audio);
    void (*enum_active_sources)(void *data, void *enum_callback, void *param);
    void (*save)(void *data, obs_data_t *settings);
    void (*load)(void *data, obs_data_t *settings);

    /* Padding for remaining fields in newer OBS versions */
    void *reserved_callbacks[32];
};

#define LOG_INFO 300
__declspec(dllimport) void obs_register_source_s(const struct obs_source_info *info, size_t size);
__declspec(dllimport) void obs_source_output_video(obs_source_t *source, const struct obs_source_frame *frame);
__declspec(dllimport) uint64_t os_gettime_ns(void);
__declspec(dllimport) void blog(int log_level, const char *format, ...);

#ifdef __cplusplus
}
#endif
