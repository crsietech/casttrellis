#define WIN32_LEAN_AND_MEAN
#include <windows.h>
#include <dshow.h>
#include <dvdmedia.h>
#include <initguid.h>
#include <olectl.h>
#include <process.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#include "../common/phonelink_shm.h"

/* {B4E8D910-5A2F-4C91-9A7B-7E6D5C4B3A21} - PhoneLink Camera */
DEFINE_GUID(CLSID_PhoneLinkVirtualCam,
    0xb4e8d910, 0x5a2f, 0x4c91, 0x9a, 0x7b, 0x7e, 0x6d, 0x5c, 0x4b, 0x3a, 0x21);

/* {B4E8D910-5A2F-4C91-9A7B-7E6D5C4B3A22} - PhoneLink Screen */
DEFINE_GUID(CLSID_PhoneLinkScreenCam,
    0xb4e8d910, 0x5a2f, 0x4c91, 0x9a, 0x7b, 0x7e, 0x6d, 0x5c, 0x4b, 0x3a, 0x22);

static HMODULE g_hModule = NULL;
static volatile LONG g_dllRefCount = 0;

static void DllAddRef() { InterlockedIncrement(&g_dllRefCount); }
static void DllRelease() { InterlockedDecrement(&g_dllRefCount); }

static AM_MEDIA_TYPE* AllocVideoMediaType(int width, int height, int fps) {
    AM_MEDIA_TYPE* mt = (AM_MEDIA_TYPE*)CoTaskMemAlloc(sizeof(AM_MEDIA_TYPE));
    if (!mt) return NULL;
    memset(mt, 0, sizeof(AM_MEDIA_TYPE));

    VIDEOINFOHEADER* vih = (VIDEOINFOHEADER*)CoTaskMemAlloc(sizeof(VIDEOINFOHEADER));
    if (!vih) {
        CoTaskMemFree(mt);
        return NULL;
    }
    memset(vih, 0, sizeof(VIDEOINFOHEADER));

    vih->AvgTimePerFrame = 10000000LL / (fps > 0 ? fps : 30);
    vih->bmiHeader.biSize = sizeof(BITMAPINFOHEADER);
    vih->bmiHeader.biWidth = width;
    vih->bmiHeader.biHeight = -height; /* top-down RGB32 */
    vih->bmiHeader.biPlanes = 1;
    vih->bmiHeader.biBitCount = 32;
    vih->bmiHeader.biCompression = BI_RGB;
    vih->bmiHeader.biSizeImage = (DWORD)(width * height * 4);

    mt->majortype = MEDIATYPE_Video;
    mt->subtype = MEDIASUBTYPE_RGB32;
    mt->bFixedSizeSamples = TRUE;
    mt->bTemporalCompression = FALSE;
    mt->lSampleSize = vih->bmiHeader.biSizeImage;
    mt->formattype = FORMAT_VideoInfo;
    mt->cbFormat = sizeof(VIDEOINFOHEADER);
    mt->pbFormat = (BYTE*)vih;
    return mt;
}

static void FreeMediaTypeFields(AM_MEDIA_TYPE* mt) {
    if (!mt) return;
    if (mt->cbFormat && mt->pbFormat) CoTaskMemFree(mt->pbFormat);
    if (mt->pUnk) mt->pUnk->Release();
    mt->cbFormat = 0;
    mt->pbFormat = NULL;
    mt->pUnk = NULL;
}

static HRESULT CopyMediaType(AM_MEDIA_TYPE* dst, const AM_MEDIA_TYPE* src) {
    *dst = *src;
    if (src->cbFormat && src->pbFormat) {
        dst->pbFormat = (BYTE*)CoTaskMemAlloc(src->cbFormat);
        if (!dst->pbFormat) return E_OUTOFMEMORY;
        memcpy(dst->pbFormat, src->pbFormat, src->cbFormat);
    }
    if (dst->pUnk) dst->pUnk->AddRef();
    return S_OK;
}

class PhoneLinkCamFilter;

class PhoneLinkMediaTypeEnum : public IEnumMediaTypes {
    volatile LONG m_ref = 1;
    int m_index = 0;
    int m_width, m_height, m_fps;
public:
    PhoneLinkMediaTypeEnum(int w, int h, int fps, int idx = 0)
        : m_index(idx), m_width(w), m_height(h), m_fps(fps) { DllAddRef(); }
    ~PhoneLinkMediaTypeEnum() { DllRelease(); }

    HRESULT STDMETHODCALLTYPE QueryInterface(REFIID riid, void** ppv) override {
        if (!ppv) return E_POINTER;
        if (riid == IID_IUnknown || riid == IID_IEnumMediaTypes) {
            *ppv = static_cast<IEnumMediaTypes*>(this);
            AddRef();
            return S_OK;
        }
        *ppv = NULL;
        return E_NOINTERFACE;
    }
    ULONG STDMETHODCALLTYPE AddRef() override { return InterlockedIncrement(&m_ref); }
    ULONG STDMETHODCALLTYPE Release() override {
        LONG r = InterlockedDecrement(&m_ref);
        if (r == 0) delete this;
        return r;
    }
    HRESULT STDMETHODCALLTYPE Next(ULONG cMediaTypes, AM_MEDIA_TYPE** ppMediaTypes, ULONG* pcFetched) override {
        if (!ppMediaTypes) return E_POINTER;
        ULONG fetched = 0;
        while (fetched < cMediaTypes && m_index == 0) {
            ppMediaTypes[fetched] = AllocVideoMediaType(m_width, m_height, m_fps);
            if (!ppMediaTypes[fetched]) return E_OUTOFMEMORY;
            fetched++;
            m_index++;
        }
        if (pcFetched) *pcFetched = fetched;
        return fetched == cMediaTypes ? S_OK : S_FALSE;
    }
    HRESULT STDMETHODCALLTYPE Skip(ULONG cMediaTypes) override {
        m_index += (int)cMediaTypes;
        return m_index <= 1 ? S_OK : S_FALSE;
    }
    HRESULT STDMETHODCALLTYPE Reset() override { m_index = 0; return S_OK; }
    HRESULT STDMETHODCALLTYPE Clone(IEnumMediaTypes** ppEnum) override {
        if (!ppEnum) return E_POINTER;
        *ppEnum = new PhoneLinkMediaTypeEnum(m_width, m_height, m_fps, m_index);
        return S_OK;
    }
};

class PhoneLinkPin : public IPin, public IAMStreamConfig, public IKsPropertySet {
    volatile LONG m_ref = 1;
    PhoneLinkCamFilter* m_filter;
    IPin* m_connected = NULL;
    IMemInputPin* m_inputPin = NULL;
    IMemAllocator* m_allocator = NULL;
    AM_MEDIA_TYPE m_mt;
    int m_width = 1280;
    int m_height = 720;
    int m_fps = 30;
    const wchar_t* m_shmName;
    HANDLE m_thread = NULL;
    volatile LONG m_streaming = 0;

    static unsigned __stdcall StreamThread(void* arg);

public:
    PhoneLinkPin(PhoneLinkCamFilter* filter, const wchar_t* shmName);
    ~PhoneLinkPin();

    void StartStreaming();
    void StopStreaming();

    HRESULT STDMETHODCALLTYPE QueryInterface(REFIID riid, void** ppv) override;
    ULONG STDMETHODCALLTYPE AddRef() override { return InterlockedIncrement(&m_ref); }
    ULONG STDMETHODCALLTYPE Release() override {
        LONG r = InterlockedDecrement(&m_ref);
        if (r == 0) delete this;
        return r;
    }

    /* IPin */
    HRESULT STDMETHODCALLTYPE Connect(IPin* pReceivePin, const AM_MEDIA_TYPE* pmt) override;
    HRESULT STDMETHODCALLTYPE ReceiveConnection(IPin* pConnector, const AM_MEDIA_TYPE* pmt) override { return E_UNEXPECTED; }
    HRESULT STDMETHODCALLTYPE Disconnect() override;
    HRESULT STDMETHODCALLTYPE ConnectedTo(IPin** pPin) override;
    HRESULT STDMETHODCALLTYPE ConnectionMediaType(AM_MEDIA_TYPE* pmt) override;
    HRESULT STDMETHODCALLTYPE QueryPinInfo(PIN_INFO* pInfo) override;
    HRESULT STDMETHODCALLTYPE QueryDirection(PIN_DIRECTION* pPinDir) override { *pPinDir = PINDIR_OUTPUT; return S_OK; }
    HRESULT STDMETHODCALLTYPE QueryId(LPWSTR* Id) override;
    HRESULT STDMETHODCALLTYPE QueryAccept(const AM_MEDIA_TYPE* pmt) override;
    HRESULT STDMETHODCALLTYPE EnumMediaTypes(IEnumMediaTypes** ppEnum) override;
    HRESULT STDMETHODCALLTYPE QueryInternalConnections(IPin** apPin, ULONG* nPin) override { return E_NOTIMPL; }
    HRESULT STDMETHODCALLTYPE EndOfStream() override { return S_OK; }
    HRESULT STDMETHODCALLTYPE BeginFlush() override { return S_OK; }
    HRESULT STDMETHODCALLTYPE EndFlush() override { return S_OK; }
    HRESULT STDMETHODCALLTYPE NewSegment(REFERENCE_TIME tStart, REFERENCE_TIME tStop, double dRate) override { return S_OK; }

    /* IAMStreamConfig */
    HRESULT STDMETHODCALLTYPE SetFormat(AM_MEDIA_TYPE* pmt) override;
    HRESULT STDMETHODCALLTYPE GetFormat(AM_MEDIA_TYPE** ppmt) override;
    HRESULT STDMETHODCALLTYPE GetNumberOfCapabilities(int* piCount, int* piSize) override;
    HRESULT STDMETHODCALLTYPE GetStreamCaps(int iIndex, AM_MEDIA_TYPE** ppmt, BYTE* pSCC) override;

    /* IKsPropertySet */
    HRESULT STDMETHODCALLTYPE Set(REFGUID, DWORD, LPVOID, DWORD, LPVOID, DWORD) override { return E_NOTIMPL; }
    HRESULT STDMETHODCALLTYPE Get(REFGUID guidPropSet, DWORD dwPropID, LPVOID pInstanceData, DWORD cbInstanceData, LPVOID pPropData, DWORD cbPropData, DWORD* pcbReturned) override;
    HRESULT STDMETHODCALLTYPE QuerySupported(REFGUID guidPropSet, DWORD dwPropID, DWORD* pTypeSupport) override;
};

class PhoneLinkPinEnum : public IEnumPins {
    volatile LONG m_ref = 1;
    IPin* m_pin;
    int m_index = 0;
public:
    PhoneLinkPinEnum(IPin* pin, int idx = 0) : m_pin(pin), m_index(idx) {
        m_pin->AddRef();
        DllAddRef();
    }
    ~PhoneLinkPinEnum() {
        m_pin->Release();
        DllRelease();
    }
    HRESULT STDMETHODCALLTYPE QueryInterface(REFIID riid, void** ppv) override {
        if (!ppv) return E_POINTER;
        if (riid == IID_IUnknown || riid == IID_IEnumPins) {
            *ppv = static_cast<IEnumPins*>(this);
            AddRef();
            return S_OK;
        }
        *ppv = NULL;
        return E_NOINTERFACE;
    }
    ULONG STDMETHODCALLTYPE AddRef() override { return InterlockedIncrement(&m_ref); }
    ULONG STDMETHODCALLTYPE Release() override {
        LONG r = InterlockedDecrement(&m_ref);
        if (r == 0) delete this;
        return r;
    }
    HRESULT STDMETHODCALLTYPE Next(ULONG cPins, IPin** ppPins, ULONG* pcFetched) override {
        if (!ppPins) return E_POINTER;
        ULONG fetched = 0;
        if (fetched < cPins && m_index == 0) {
            ppPins[fetched] = m_pin;
            m_pin->AddRef();
            fetched++;
            m_index++;
        }
        if (pcFetched) *pcFetched = fetched;
        return fetched == cPins ? S_OK : S_FALSE;
    }
    HRESULT STDMETHODCALLTYPE Skip(ULONG cPins) override {
        m_index += (int)cPins;
        return m_index <= 1 ? S_OK : S_FALSE;
    }
    HRESULT STDMETHODCALLTYPE Reset() override { m_index = 0; return S_OK; }
    HRESULT STDMETHODCALLTYPE Clone(IEnumPins** ppEnum) override {
        if (!ppEnum) return E_POINTER;
        *ppEnum = new PhoneLinkPinEnum(m_pin, m_index);
        return S_OK;
    }
};

class PhoneLinkCamFilter : public IBaseFilter {
    volatile LONG m_ref = 1;
    FILTER_STATE m_state = State_Stopped;
    IFilterGraph* m_graph = NULL;
    IReferenceClock* m_clock = NULL;
    PhoneLinkPin* m_pin;
    CLSID m_clsid;
    const wchar_t* m_name;
public:
    PhoneLinkCamFilter(REFCLSID clsid, const wchar_t* name, const wchar_t* shmName)
        : m_clsid(clsid), m_name(name) {
        DllAddRef();
        m_pin = new PhoneLinkPin(this, shmName);
    }
    ~PhoneLinkCamFilter() {
        m_pin->StopStreaming();
        m_pin->Release();
        if (m_clock) m_clock->Release();
        DllRelease();
    }

    HRESULT STDMETHODCALLTYPE QueryInterface(REFIID riid, void** ppv) override {
        if (!ppv) return E_POINTER;
        if (riid == IID_IUnknown || riid == IID_IPersist || riid == IID_IMediaFilter || riid == IID_IBaseFilter) {
            *ppv = static_cast<IBaseFilter*>(this);
            AddRef();
            return S_OK;
        }
        *ppv = NULL;
        return E_NOINTERFACE;
    }
    ULONG STDMETHODCALLTYPE AddRef() override { return InterlockedIncrement(&m_ref); }
    ULONG STDMETHODCALLTYPE Release() override {
        LONG r = InterlockedDecrement(&m_ref);
        if (r == 0) delete this;
        return r;
    }

    HRESULT STDMETHODCALLTYPE GetClassID(CLSID* pClsID) override { *pClsID = m_clsid; return S_OK; }
    HRESULT STDMETHODCALLTYPE Stop() override { m_state = State_Stopped; m_pin->StopStreaming(); return S_OK; }
    HRESULT STDMETHODCALLTYPE Pause() override { m_state = State_Paused; return S_OK; }
    HRESULT STDMETHODCALLTYPE Run(REFERENCE_TIME tStart) override { m_state = State_Running; m_pin->StartStreaming(); return S_OK; }
    HRESULT STDMETHODCALLTYPE GetState(DWORD, FILTER_STATE* State) override { *State = m_state; return S_OK; }
    HRESULT STDMETHODCALLTYPE SetSyncSource(IReferenceClock* pClock) override {
        if (m_clock) m_clock->Release();
        m_clock = pClock;
        if (m_clock) m_clock->AddRef();
        return S_OK;
    }
    HRESULT STDMETHODCALLTYPE GetSyncSource(IReferenceClock** pClock) override {
        *pClock = m_clock;
        if (m_clock) m_clock->AddRef();
        return S_OK;
    }
    HRESULT STDMETHODCALLTYPE EnumPins(IEnumPins** ppEnum) override {
        *ppEnum = new PhoneLinkPinEnum(m_pin);
        return S_OK;
    }
    HRESULT STDMETHODCALLTYPE FindPin(LPCWSTR Id, IPin** ppPin) override {
        if (Id && wcscmp(Id, L"Capture") == 0) {
            *ppPin = m_pin;
            m_pin->AddRef();
            return S_OK;
        }
        *ppPin = NULL;
        return VFW_E_NOT_FOUND;
    }
    HRESULT STDMETHODCALLTYPE QueryFilterInfo(FILTER_INFO* pInfo) override {
        wcscpy_s(pInfo->achName, m_name);
        pInfo->pGraph = m_graph;
        if (m_graph) m_graph->AddRef();
        return S_OK;
    }
    HRESULT STDMETHODCALLTYPE JoinFilterGraph(IFilterGraph* pGraph, LPCWSTR) override {
        m_graph = pGraph;
        return S_OK;
    }
    HRESULT STDMETHODCALLTYPE QueryVendorInfo(LPWSTR* pVendorInfo) override { return E_NOTIMPL; }
};

PhoneLinkPin::PhoneLinkPin(PhoneLinkCamFilter* filter, const wchar_t* shmName)
    : m_filter(filter), m_shmName(shmName) {
    DllAddRef();
    memset(&m_mt, 0, sizeof(m_mt));
    AM_MEDIA_TYPE* def = AllocVideoMediaType(m_width, m_height, m_fps);
    if (def) {
        m_mt = *def;
        CoTaskMemFree(def);
    }
}

PhoneLinkPin::~PhoneLinkPin() {
    StopStreaming();
    FreeMediaTypeFields(&m_mt);
    if (m_allocator) m_allocator->Release();
    if (m_inputPin) m_inputPin->Release();
    if (m_connected) m_connected->Release();
    DllRelease();
}

HRESULT STDMETHODCALLTYPE PhoneLinkPin::QueryInterface(REFIID riid, void** ppv) {
    if (!ppv) return E_POINTER;
    if (riid == IID_IUnknown || riid == IID_IPin) {
        *ppv = static_cast<IPin*>(this);
        AddRef();
        return S_OK;
    }
    if (riid == IID_IAMStreamConfig) {
        *ppv = static_cast<IAMStreamConfig*>(this);
        AddRef();
        return S_OK;
    }
    if (riid == IID_IKsPropertySet) {
        *ppv = static_cast<IKsPropertySet*>(this);
        AddRef();
        return S_OK;
    }
    *ppv = NULL;
    return E_NOINTERFACE;
}

HRESULT STDMETHODCALLTYPE PhoneLinkPin::QueryAccept(const AM_MEDIA_TYPE* pmt) {
    if (!pmt) return E_POINTER;
    if (pmt->majortype == MEDIATYPE_Video && pmt->subtype == MEDIASUBTYPE_RGB32 && pmt->formattype == FORMAT_VideoInfo)
        return S_OK;
    return S_FALSE;
}

HRESULT STDMETHODCALLTYPE PhoneLinkPin::Connect(IPin* pReceivePin, const AM_MEDIA_TYPE* pmt) {
    if (!pReceivePin) return E_POINTER;
    if (m_connected) return VFW_E_ALREADY_CONNECTED;

    AM_MEDIA_TYPE chosen;
    memset(&chosen, 0, sizeof(chosen));
    if (pmt && QueryAccept(pmt) == S_OK) {
        CopyMediaType(&chosen, pmt);
    } else {
        CopyMediaType(&chosen, &m_mt);
    }

    HRESULT hr = pReceivePin->ReceiveConnection(this, &chosen);
    if (FAILED(hr)) {
        FreeMediaTypeFields(&chosen);
        return hr;
    }

    IMemInputPin* inputPin = NULL;
    hr = pReceivePin->QueryInterface(IID_IMemInputPin, (void**)&inputPin);
    if (FAILED(hr)) {
        pReceivePin->Disconnect();
        FreeMediaTypeFields(&chosen);
        return hr;
    }

    ALLOCATOR_PROPERTIES req = { 2, (long)chosen.lSampleSize, 1, 0 }, actual = {};
    IMemAllocator* alloc = NULL;
    hr = inputPin->GetAllocator(&alloc);
    if (FAILED(hr)) {
        hr = CoCreateInstance(CLSID_MemoryAllocator, NULL, CLSCTX_INPROC_SERVER, IID_IMemAllocator, (void**)&alloc);
    }
    if (SUCCEEDED(hr) && alloc) {
        alloc->SetProperties(&req, &actual);
        inputPin->NotifyAllocator(alloc, FALSE);
    }

    FreeMediaTypeFields(&m_mt);
    m_mt = chosen;
    if (m_mt.pbFormat) {
        VIDEOINFOHEADER* vih = (VIDEOINFOHEADER*)m_mt.pbFormat;
        m_width = vih->bmiHeader.biWidth;
        m_height = abs(vih->bmiHeader.biHeight);
    }
    m_connected = pReceivePin;
    m_connected->AddRef();
    m_inputPin = inputPin;
    m_allocator = alloc;
    return S_OK;
}

HRESULT STDMETHODCALLTYPE PhoneLinkPin::Disconnect() {
    if (!m_connected) return S_FALSE;
    StopStreaming();
    if (m_allocator) { m_allocator->Release(); m_allocator = NULL; }
    if (m_inputPin) { m_inputPin->Release(); m_inputPin = NULL; }
    m_connected->Release();
    m_connected = NULL;
    return S_OK;
}

HRESULT STDMETHODCALLTYPE PhoneLinkPin::ConnectedTo(IPin** pPin) {
    if (!pPin) return E_POINTER;
    *pPin = m_connected;
    if (!m_connected) return VFW_E_NOT_CONNECTED;
    m_connected->AddRef();
    return S_OK;
}

HRESULT STDMETHODCALLTYPE PhoneLinkPin::ConnectionMediaType(AM_MEDIA_TYPE* pmt) {
    if (!m_connected) return VFW_E_NOT_CONNECTED;
    return CopyMediaType(pmt, &m_mt);
}

HRESULT STDMETHODCALLTYPE PhoneLinkPin::QueryPinInfo(PIN_INFO* pInfo) {
    pInfo->pFilter = m_filter;
    if (m_filter) m_filter->AddRef();
    pInfo->dir = PINDIR_OUTPUT;
    wcscpy_s(pInfo->achName, L"Capture");
    return S_OK;
}

HRESULT STDMETHODCALLTYPE PhoneLinkPin::QueryId(LPWSTR* Id) {
    *Id = (LPWSTR)CoTaskMemAlloc(sizeof(L"Capture"));
    if (!*Id) return E_OUTOFMEMORY;
    wcscpy_s(*Id, 8, L"Capture");
    return S_OK;
}

HRESULT STDMETHODCALLTYPE PhoneLinkPin::EnumMediaTypes(IEnumMediaTypes** ppEnum) {
    *ppEnum = new PhoneLinkMediaTypeEnum(m_width, m_height, m_fps);
    return S_OK;
}

HRESULT STDMETHODCALLTYPE PhoneLinkPin::SetFormat(AM_MEDIA_TYPE* pmt) {
    if (!pmt || QueryAccept(pmt) != S_OK) return VFW_E_INVALIDMEDIATYPE;
    FreeMediaTypeFields(&m_mt);
    CopyMediaType(&m_mt, pmt);
    VIDEOINFOHEADER* vih = (VIDEOINFOHEADER*)m_mt.pbFormat;
    m_width = vih->bmiHeader.biWidth;
    m_height = abs(vih->bmiHeader.biHeight);
    m_fps = vih->AvgTimePerFrame > 0 ? (int)(10000000LL / vih->AvgTimePerFrame) : 30;
    return S_OK;
}

HRESULT STDMETHODCALLTYPE PhoneLinkPin::GetFormat(AM_MEDIA_TYPE** ppmt) {
    if (!ppmt) return E_POINTER;
    *ppmt = AllocVideoMediaType(m_width, m_height, m_fps);
    return *ppmt ? S_OK : E_OUTOFMEMORY;
}

HRESULT STDMETHODCALLTYPE PhoneLinkPin::GetNumberOfCapabilities(int* piCount, int* piSize) {
    *piCount = 2;
    *piSize = sizeof(VIDEO_STREAM_CONFIG_CAPS);
    return S_OK;
}

HRESULT STDMETHODCALLTYPE PhoneLinkPin::GetStreamCaps(int iIndex, AM_MEDIA_TYPE** ppmt, BYTE* pSCC) {
    if (iIndex < 0 || iIndex > 1) return S_FALSE;
    int w = (iIndex == 0) ? 1280 : 1920;
    int h = (iIndex == 0) ? 720 : 1080;
    *ppmt = AllocVideoMediaType(w, h, 30);
    if (pSCC) {
        VIDEO_STREAM_CONFIG_CAPS* scc = (VIDEO_STREAM_CONFIG_CAPS*)pSCC;
        memset(scc, 0, sizeof(VIDEO_STREAM_CONFIG_CAPS));
        scc->guid = FORMAT_VideoInfo;
        scc->VideoStandard = AnalogVideo_None;
        scc->InputSize.cx = w; scc->InputSize.cy = h;
        scc->MinOutputSize.cx = 640; scc->MinOutputSize.cy = 480;
        scc->MaxOutputSize.cx = 1920; scc->MaxOutputSize.cy = 1080;
        scc->MinFrameInterval = 10000000LL / 60;
        scc->MaxFrameInterval = 10000000LL / 15;
    }
    return S_OK;
}

HRESULT STDMETHODCALLTYPE PhoneLinkPin::Get(REFGUID guidPropSet, DWORD dwPropID, LPVOID, DWORD, LPVOID pPropData, DWORD cbPropData, DWORD* pcbReturned) {
    if (guidPropSet != AMPROPSETID_Pin || dwPropID != AMPROPERTY_PIN_CATEGORY) return E_PROP_SET_UNSUPPORTED;
    if (pcbReturned) *pcbReturned = sizeof(GUID);
    if (cbPropData < sizeof(GUID)) return E_UNEXPECTED;
    *(GUID*)pPropData = PIN_CATEGORY_CAPTURE;
    return S_OK;
}

HRESULT STDMETHODCALLTYPE PhoneLinkPin::QuerySupported(REFGUID guidPropSet, DWORD dwPropID, DWORD* pTypeSupport) {
    if (guidPropSet != AMPROPSETID_Pin || dwPropID != AMPROPERTY_PIN_CATEGORY) return E_PROP_SET_UNSUPPORTED;
    if (pTypeSupport) *pTypeSupport = KSPROPERTY_SUPPORT_GET;
    return S_OK;
}

void PhoneLinkPin::StartStreaming() {
    if (InterlockedCompareExchange(&m_streaming, 1, 0) == 0) {
        m_thread = (HANDLE)_beginthreadex(NULL, 0, StreamThread, this, 0, NULL);
    }
}

void PhoneLinkPin::StopStreaming() {
    if (InterlockedCompareExchange(&m_streaming, 0, 1) == 1) {
        if (m_thread) {
            WaitForSingleObject(m_thread, 2000);
            CloseHandle(m_thread);
            m_thread = NULL;
        }
    }
}

unsigned __stdcall PhoneLinkPin::StreamThread(void* arg) {
    PhoneLinkPin* pin = (PhoneLinkPin*)arg;
    if (!pin->m_allocator || !pin->m_inputPin) return 0;
    pin->m_allocator->Commit();

    HANDLE hMap = NULL;
    const PhoneLinkShmHeader* hdr = NULL;
    uint64_t lastSeq = 0;
    REFERENCE_TIME rt = 0;
    REFERENCE_TIME frameDur = 10000000LL / (pin->m_fps > 0 ? pin->m_fps : 30);

    while (InterlockedCompareExchange(&pin->m_streaming, 1, 1) == 1) {
        if (!hMap) {
            hMap = OpenFileMappingW(FILE_MAP_READ, FALSE, pin->m_shmName);
            if (hMap) {
                hdr = (const PhoneLinkShmHeader*)MapViewOfFile(hMap, FILE_MAP_READ, 0, 0, PHONELINK_SHM_TOTAL_SIZE);
                if (!hdr) { CloseHandle(hMap); hMap = NULL; }
            }
        }

        IMediaSample* sample = NULL;
        if (FAILED(pin->m_allocator->GetBuffer(&sample, NULL, NULL, 0)) || !sample) {
            Sleep(10);
            continue;
        }

        BYTE* dst = NULL;
        sample->GetPointer(&dst);
        long dstSize = sample->GetSize();

        bool copied = false;
        if (hdr && hdr->magic == PHONELINK_SHM_MAGIC && hdr->active && hdr->width > 0 && hdr->height > 0) {
            uint64_t s1 = hdr->frame_seq;
            if ((s1 & 1ULL) == 0 && s1 != lastSeq) {
                uint32_t w = hdr->width;
                uint32_t h = hdr->height;
                uint32_t stride = hdr->stride;
                const uint8_t* src = (const uint8_t*)hdr + sizeof(PhoneLinkShmHeader);
                long outW = pin->m_width;
                long outH = pin->m_height;
                if ((long)(outW * outH * 4) <= dstSize) {
                    if ((long)w == outW && (long)h == outH) {
                        for (uint32_t y = 0; y < h; y++) {
                            memcpy(dst + y * (w * 4), src + y * stride, w * 4);
                        }
                    } else {
                        /* Aspect-preserving nearest-neighbor fit into DirectShow output buffer */
                        memset(dst, 0, (size_t)(outW * outH * 4));
                        double scaleX = (double)outW / (double)w;
                        double scaleY = (double)outH / (double)h;
                        double scale = scaleX < scaleY ? scaleX : scaleY;
                        long fitW = (long)(w * scale);
                        long fitH = (long)(h * scale);
                        if (fitW < 1) fitW = 1;
                        if (fitH < 1) fitH = 1;
                        long offX = (outW - fitW) / 2;
                        long offY = (outH - fitH) / 2;
                        for (long dy = 0; dy < fitH; dy++) {
                            uint32_t sy = (uint32_t)((dy * h) / fitH);
                            const uint32_t* srcRow = (const uint32_t*)(src + sy * stride);
                            uint32_t* dstRow = (uint32_t*)(dst + ((offY + dy) * outW + offX) * 4);
                            for (long dx = 0; dx < fitW; dx++) {
                                uint32_t sx = (uint32_t)((dx * w) / fitW);
                                dstRow[dx] = srcRow[sx];
                            }
                        }
                    }
                    MemoryBarrier();
                    if (hdr->frame_seq == s1) {
                        lastSeq = s1;
                        copied = true;
                    }
                }
            }
        }

        if (!copied) {
            memset(dst, 0, (size_t)min(dstSize, (long)(pin->m_width * pin->m_height * 4)));
            Sleep(16);
        }

        sample->SetActualDataLength(pin->m_width * pin->m_height * 4);
        REFERENCE_TIME rtEnd = rt + frameDur;
        sample->SetTime(&rt, &rtEnd);
        sample->SetSyncPoint(TRUE);
        rt = rtEnd;

        pin->m_inputPin->Receive(sample);
        sample->Release();
    }

    if (hdr) UnmapViewOfFile(hdr);
    if (hMap) CloseHandle(hMap);
    pin->m_allocator->Decommit();
    return 0;
}

class PhoneLinkClassFactory : public IClassFactory {
    volatile LONG m_ref = 1;
    bool m_isScreen;
public:
    PhoneLinkClassFactory(bool isScreen) : m_isScreen(isScreen) { DllAddRef(); }
    ~PhoneLinkClassFactory() { DllRelease(); }
    HRESULT STDMETHODCALLTYPE QueryInterface(REFIID riid, void** ppv) override {
        if (!ppv) return E_POINTER;
        if (riid == IID_IUnknown || riid == IID_IClassFactory) {
            *ppv = static_cast<IClassFactory*>(this);
            AddRef();
            return S_OK;
        }
        *ppv = NULL;
        return E_NOINTERFACE;
    }
    ULONG STDMETHODCALLTYPE AddRef() override { return InterlockedIncrement(&m_ref); }
    ULONG STDMETHODCALLTYPE Release() override {
        LONG r = InterlockedDecrement(&m_ref);
        if (r == 0) delete this;
        return r;
    }
    HRESULT STDMETHODCALLTYPE CreateInstance(IUnknown* pUnkOuter, REFIID riid, void** ppv) override {
        if (pUnkOuter) return CLASS_E_NOAGGREGATION;
        PhoneLinkCamFilter* filter = m_isScreen
            ? new PhoneLinkCamFilter(CLSID_PhoneLinkScreenCam, L"PhoneLink Screen", PHONELINK_SHM_SCREEN)
            : new PhoneLinkCamFilter(CLSID_PhoneLinkVirtualCam, L"PhoneLink Camera", PHONELINK_SHM_CAMERA);
        HRESULT hr = filter->QueryInterface(riid, ppv);
        filter->Release();
        return hr;
    }
    HRESULT STDMETHODCALLTYPE LockServer(BOOL fLock) override {
        if (fLock) DllAddRef(); else DllRelease();
        return S_OK;
    }
};

extern "C" {

BOOL WINAPI DllMain(HINSTANCE hinst, DWORD reason, LPVOID) {
    if (reason == DLL_PROCESS_ATTACH) {
        g_hModule = hinst;
        DisableThreadLibraryCalls(hinst);
    }
    return TRUE;
}

STDAPI DllGetClassObject(REFCLSID rclsid, REFIID riid, LPVOID* ppv) {
    if (rclsid != CLSID_PhoneLinkVirtualCam && rclsid != CLSID_PhoneLinkScreenCam)
        return CLASS_E_CLASSNOTAVAILABLE;
    PhoneLinkClassFactory* cf = new PhoneLinkClassFactory(rclsid == CLSID_PhoneLinkScreenCam);
    HRESULT hr = cf->QueryInterface(riid, ppv);
    cf->Release();
    return hr;
}

STDAPI DllCanUnloadNow(void) {
    return g_dllRefCount == 0 ? S_OK : S_FALSE;
}

static void RegisterClsidInHKCU(REFCLSID clsid, const wchar_t* path) {
    wchar_t clsidStr[64];
    StringFromGUID2(clsid, clsidStr, 64);

    wchar_t keyPath[256];
    swprintf_s(keyPath, L"Software\\Classes\\CLSID\\%s\\InprocServer32", clsidStr);
    HKEY hKey = NULL;
    if (RegCreateKeyExW(HKEY_CURRENT_USER, keyPath, 0, NULL, 0, KEY_WRITE, NULL, &hKey, NULL) == ERROR_SUCCESS) {
        RegSetValueExW(hKey, NULL, 0, REG_SZ, (const BYTE*)path, (DWORD)((wcslen(path) + 1) * sizeof(wchar_t)));
        const wchar_t* model = L"Both";
        RegSetValueExW(hKey, L"ThreadingModel", 0, REG_SZ, (const BYTE*)model, (DWORD)((wcslen(model) + 1) * sizeof(wchar_t)));
        RegCloseKey(hKey);
    }
}

STDAPI DllRegisterServer(void) {
    wchar_t path[MAX_PATH];
    GetModuleFileNameW(g_hModule, path, MAX_PATH);

    RegisterClsidInHKCU(CLSID_PhoneLinkVirtualCam, path);
    RegisterClsidInHKCU(CLSID_PhoneLinkScreenCam, path);

    CoInitialize(NULL);
    IFilterMapper2* fm = NULL;
    HRESULT hr = CoCreateInstance(CLSID_FilterMapper2, NULL, CLSCTX_INPROC_SERVER, IID_IFilterMapper2, (void**)&fm);
    if (SUCCEEDED(hr) && fm) {
        REGFILTER2 rf2 = {};
        rf2.dwVersion = 1;
        rf2.dwMerit = MERIT_DO_NOT_USE;
        rf2.cPins = 0;
        IMoniker* moniker = NULL;
        hr = fm->RegisterFilter(CLSID_PhoneLinkVirtualCam, L"PhoneLink Camera", &moniker, &CLSID_VideoInputDeviceCategory, L"PhoneLink Camera", &rf2);
        if (moniker) { moniker->Release(); moniker = NULL; }
        fm->RegisterFilter(CLSID_PhoneLinkScreenCam, L"PhoneLink Screen", &moniker, &CLSID_VideoInputDeviceCategory, L"PhoneLink Screen", &rf2);
        if (moniker) moniker->Release();
        fm->Release();
    }
    CoUninitialize();
    return hr;
}

STDAPI DllUnregisterServer(void) {
    CoInitialize(NULL);
    IFilterMapper2* fm = NULL;
    if (SUCCEEDED(CoCreateInstance(CLSID_FilterMapper2, NULL, CLSCTX_INPROC_SERVER, IID_IFilterMapper2, (void**)&fm)) && fm) {
        fm->UnregisterFilter(&CLSID_VideoInputDeviceCategory, L"PhoneLink Camera", CLSID_PhoneLinkVirtualCam);
        fm->UnregisterFilter(&CLSID_VideoInputDeviceCategory, L"PhoneLink Screen", CLSID_PhoneLinkScreenCam);
        fm->Release();
    }
    CoUninitialize();
    return S_OK;
}

}
