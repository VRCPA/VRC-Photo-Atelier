// Exercise our filter directly: no camera registration or external application.
#include "softcamcore/DShowSoftcam.h"

#include <algorithm>
#include <array>
#include <cstdio>
#include <cstring>
#include <future>
#include <limits>
#include <mutex>
#include <stdexcept>
#include <vector>

namespace {

void expect(bool condition, const char* message)
{
    if (!condition) throw std::runtime_error(message);
}

std::size_t dibSize(int width, int height)
{
    return ((std::size_t(width) * 3 + 3) & ~std::size_t(3)) * height;
}

std::array<BYTE, 3> pixel(int x, int y)
{
    // Distinct channels and rows expose channel swaps, flips and wrong scaling.
    return { BYTE(x * 13 + y * 7), BYTE(x * 3 + y * 17 + 45), BYTE(x * 29 + y * 5 + 97) };
}

void writePattern(softcam::FrameBuffer& sender, int width, int height)
{
    std::vector<BYTE> source(std::size_t(width) * height * 3);
    for (int y = 0; y < height; y++)
    {
        for (int x = 0; x < width; x++)
        {
            const auto color = pixel(x, y);
            std::memcpy(source.data() + (std::size_t(y) * width + x) * 3, color.data(), 3);
        }
    }
    sender.write(source.data());
}

struct GuardedDIB
{
    static constexpr std::size_t guard = 32;
    std::size_t capacity;
    std::vector<BYTE> bytes;

    GuardedDIB(int width, int height) :
        capacity(dibSize(width, height)), bytes(capacity + guard * 2, 0xA5) {}

    BYTE* data() { return bytes.data() + guard; }
    void checkGuards() const
    {
        expect(std::all_of(bytes.begin(), bytes.begin() + guard, [](BYTE v) { return v == 0xA5; }),
               "DIB prefix overwritten");
        expect(std::all_of(bytes.end() - guard, bytes.end(), [](BYTE v) { return v == 0xA5; }),
               "DIB suffix overwritten");
    }
    void checkUntouched() const
    {
        expect(std::all_of(bytes.begin(), bytes.end(), [](BYTE v) { return v == 0xA5; }),
               "Invalid transfer wrote to destination");
    }
    void checkPattern(int width, int height, int source_width, int source_height)
    {
        checkGuards();
        const auto stride = capacity / height;
        for (int y = 0; y < height; y++)
        {
            for (int x = 0; x < width; x++)
            {
                const auto color = pixel(x * source_width / width,
                                         (height - 1 - y) * source_height / height);
                expect(std::memcmp(data() + y * stride + x * 3, color.data(), 3) == 0,
                       "Wrong scaled pixel, BGR channels or bottom-up row order");
            }
            for (std::size_t p = std::size_t(width) * 3; p < stride; p++)
                expect(data()[y * stride + p] == 0, "DIB row padding is not zero");
        }
    }
};

void testTransfers()
{
    auto sender = softcam::FrameBuffer::create(4, 4);
    expect(bool(sender), "Cannot create isolated test sender");
    writePattern(sender, 4, 4);
    for (auto dimensions : { std::array<int, 2>{4, 4}, {8, 8}, {8, 4}, {4, 8}, {2, 2}, {5, 3}, {1, 1} })
    {
        const int width = dimensions[0], height = dimensions[1];
        GuardedDIB dib(width, height);
        uint64_t counter = 0;
        expect(sender.transferToDIB(dib.data(), dib.capacity, width, height, &counter), "Transfer failed");
        expect(counter == 1, "Transfer lost frame counter");
        dib.checkPattern(width, height, 4, 4);
    }

    GuardedDIB invalid(4, 4);
    uint64_t counter = 99;
    expect(!sender.transferToDIB(invalid.data(), invalid.capacity - 1, 4, 4, &counter), "Accepted short DIB");
    expect(counter == 0, "Invalid transfer retained frame counter");
    expect(!sender.transferToDIB(nullptr, invalid.capacity, 4, 4, &counter), "Accepted null DIB");
    expect(!sender.transferToDIB(invalid.data(), invalid.capacity, 4, 4, nullptr), "Accepted null counter");
    for (int bad : {0, -1, 16385, (std::numeric_limits<int>::max)()})
    {
        expect(!sender.transferToDIB(invalid.data(), invalid.capacity, bad, 4, &counter), "Accepted invalid width");
        expect(!sender.transferToDIB(invalid.data(), invalid.capacity, 4, bad, &counter), "Accepted invalid height");
    }
    invalid.checkUntouched();

    // Corrupt only protocol metadata, taking the same mutex as the real sender.
    // Both open() and a copy after open() must reject invalid extents/dimensions.
    softcam::NamedMutex mutex("VRCPA_VCam_Shm_v1/NamedMutex");
    const auto corrupt = [&](std::size_t offset, const void* value, std::size_t length) {
        auto header = static_cast<BYTE*>(sender.handle());
        std::array<BYTE, 8> saved;
        {
            std::lock_guard<softcam::NamedMutex> lock(mutex);
            std::memcpy(saved.data(), header, saved.size());
            std::memcpy(header + offset, value, length);
        }
        const bool copied = sender.transferToDIB(invalid.data(), invalid.capacity, 4, 4, &counter);
        const bool opened = bool(softcam::FrameBuffer::open());
        {
            std::lock_guard<softcam::NamedMutex> lock(mutex);
            std::memcpy(header, saved.data(), saved.size());
        }
        expect(!copied && !opened, "Accepted corrupt shared frame metadata");
        invalid.checkUntouched();
    };
    for (uint32_t offset : {uint32_t(0), (std::numeric_limits<uint32_t>::max)()})
        corrupt(0, &offset, sizeof(offset));
    for (uint16_t dimension : {uint16_t(0), uint16_t(3), uint16_t(16384)})
    {
        corrupt(4, &dimension, sizeof(dimension));
        corrupt(6, &dimension, sizeof(dimension));
    }
    sender.release();
    counter = 99;
    expect(!sender.transferToDIB(invalid.data(), invalid.capacity, 4, 4, &counter), "Copied absent shared memory");
    expect(counter == 0, "Absent mapping retained frame counter");
    invalid.checkUntouched();
    std::puts("DIB fast/scaled paths, padding, channels and invalid-buffer checks passed");
}

struct FilterDeleter
{
    void operator()(softcam::Softcam* filter) const { filter->NonDelegatingRelease(); }
};

void testResolutionSwitches(int width, int height)
{
    auto sender = softcam::FrameBuffer::create(width, height, 30.0f);
    expect(bool(sender), "Cannot create resolution-switch sender");
    HRESULT hr = S_OK;
    std::unique_ptr<softcam::Softcam, FilterDeleter> filter(
        static_cast<softcam::Softcam*>(softcam::Softcam::CreateInstance(nullptr, GUID_NULL, &hr)));
    expect(bool(filter), "Cannot create filter");
    filter->NonDelegatingAddRef();
    expect(SUCCEEDED(hr) && filter->valid(), "Filter initialization failed");
    auto stream = static_cast<softcam::SoftcamStream*>(filter->GetPin(0));
    expect(stream && SUCCEEDED(stream->OnThreadCreate()), "Cannot initialize stream");
    GuardedDIB dib(width, height);
    CMemAllocator allocator(NAME("Test allocator"), nullptr, &hr);
    CMediaSample sample(NAME("Test sample"), &allocator, &hr, dib.data(), LONG(dib.capacity));
    expect(SUCCEEDED(hr), "Cannot create media sample");
    REFERENCE_TIME previous_end = 0;
    const auto fill = [&] {
        expect(SUCCEEDED(stream->FillBuffer(&sample)), "FillBuffer failed");
        REFERENCE_TIME start = -1, end = -1;
        expect(SUCCEEDED(sample.GetTime(&start, &end)), "Missing sample timestamp");
        expect(start == previous_end && end - start == 330000, "CRefTime millisecond conversion changed");
        previous_end = end;
        dib.checkGuards();
    };
    writePattern(sender, width, height);
    fill();
    dib.checkPattern(width, height, width, height);

    // Keep the very same filter, pin and output sample across repeated restarts.
    for (auto dimensions : { std::array<int, 2>{1920, 1080}, {1280, 720}, {1920, 1080}, {1280, 720} })
    {
        sender.deactivate();
        sender.release();
        auto restarting = std::async(std::launch::async, [dimensions] {
            return softcam::FrameBuffer::create(dimensions[0], dimensions[1], 60.0f);
        });
        fill();
        expect(std::all_of(dib.data(), dib.data() + dib.capacity, [](BYTE v) { return v == 0; }),
               "Stopped sender retained a previous frame");
        sender = restarting.get();
        expect(bool(sender), "Sender restart failed while receiver remained alive");
        writePattern(sender, dimensions[0], dimensions[1]);
        fill();
        dib.checkPattern(width, height, dimensions[0], dimensions[1]);
        CMediaType media_type;
        expect(SUCCEEDED(stream->GetMediaType(&media_type)), "Cannot read output media type");
        auto format = reinterpret_cast<VIDEOINFOHEADER*>(media_type.Format());
        expect(format && format->bmiHeader.biWidth == width && format->bmiHeader.biHeight == height &&
               format->bmiHeader.biBitCount == 24, "Source restart changed negotiated output format");
    }
    GuardedDIB short_dib(width, height);
    CMediaSample short_sample(NAME("Short sample"), &allocator, &hr, short_dib.data(), LONG(short_dib.capacity - 1));
    expect(stream->FillBuffer(&short_sample) == VFW_E_BUFFER_OVERFLOW, "FillBuffer accepted undersized sample");
    short_dib.checkUntouched();
    expect(stream->FillBuffer(nullptr) == E_POINTER, "FillBuffer accepted null sample");
    sender.deactivate();
    fill();
    sender.release();
    std::printf("Persistent %dx%d filter survived repeated 720p/1080p source switches\n", width, height);
}

} // namespace

int main()
{
    try
    {
        testTransfers();
        testResolutionSwitches(1280, 720);
        testResolutionSwitches(1920, 1080);
        return 0;
    }
    catch (const std::exception& error)
    {
        std::fprintf(stderr, "Native frame regression failed: %s\n", error.what());
        return 1;
    }
}
