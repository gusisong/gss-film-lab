// vogel_runner.cpp — Production headless Vogel FilmSession runner for Modal Path C (Mesa llvmpipe Vulkan).
// Single-pass DevelopedFilm caching: emits SDR RGBA8Unorm PPM and optional HDR RGBA16Float linear Display P3
// raw buffer for libultrahdr ISO 21496-1 + Ultra HDR XMP dual-standard encoding.

#include "film/assets/pack_loader.hpp"
#include "film/assets/reflectance_prior.hpp"
#include "film/compute/backend.hpp"
#include "film/session/sessions.hpp"

#include <algorithm>
#include <array>
#include <chrono>
#include <cmath>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <fstream>
#include <iostream>
#include <string>
#include <string_view>
#include <vector>

namespace {

using namespace film::core;
using namespace film::assets;
using namespace film::compute;
using namespace film::graph;
using namespace film::print;
using namespace film::lens;
using namespace film::session;

bool readRawRgba32f(const std::string& path, uint32_t& w, uint32_t& h, std::vector<float>& out) {
    std::ifstream f(path, std::ios::binary);
    if (!f) return false;
    uint32_t hdr[4] = {0, 0, 0, 0}; // magic 'RF32', w, h, channels
    f.read(reinterpret_cast<char*>(hdr), sizeof(hdr));
    if (!f || hdr[0] != 0x32334652u || hdr[3] != 4u || hdr[1] == 0 || hdr[2] == 0) return false;
    w = hdr[1];
    h = hdr[2];
    size_t count = static_cast<size_t>(w) * h * 4u;
    out.resize(count);
    f.read(reinterpret_cast<char*>(out.data()), static_cast<std::streamsize>(count * sizeof(float)));
    return f.good();
}

bool writePpm8(const std::string& path, uint32_t w, uint32_t h, const std::vector<uint8_t>& rgba) {
    std::ofstream f(path, std::ios::binary);
    if (!f) return false;
    f << "P6\n" << w << " " << h << "\n255\n";
    std::vector<uint8_t> rgb(static_cast<size_t>(w) * h * 3u);
    for (size_t i = 0; i < static_cast<size_t>(w) * h; ++i) {
        rgb[i * 3 + 0] = rgba[i * 4 + 0];
        rgb[i * 3 + 1] = rgba[i * 4 + 1];
        rgb[i * 3 + 2] = rgba[i * 4 + 2];
    }
    f.write(reinterpret_cast<const char*>(rgb.data()), static_cast<std::streamsize>(rgb.size()));
    return f.good();
}

bool writeRawFile(const std::string& path, const void* data, size_t bytes) {
    std::ofstream f(path, std::ios::binary);
    if (!f) return false;
    f.write(reinterpret_cast<const char*>(data), static_cast<std::streamsize>(bytes));
    return f.good();
}

Spectrum81 vcFilterTransmittance(float magenta, float yellow) {
    const float vcM = std::clamp(magenta, 0.0f, 1.5f);
    const float vcY = std::clamp(yellow, 0.0f, 1.5f);
    Spectrum81 t{};
    for (size_t i = 0; i < kSpectralBands; ++i) {
        const float wl = 380.0f + 5.0f * static_cast<float>(i);
        const float m = std::exp(-0.5f * std::pow((wl - 550.0f) / 45.0f, 2.0f));
        const float y = 1.0f / (1.0f + std::exp((wl - 500.0f) / 12.0f));
        t[i] = std::pow(10.0f, -vcM * m - vcY * y);
    }
    return t;
}

Spectrum81 cutFilterTransmittance(float cutNm, float slopeNm) {
    Spectrum81 t{};
    for (size_t i = 0; i < kSpectralBands; ++i) {
        const float wl = 380.0f + 5.0f * static_cast<float>(i);
        t[i] = std::clamp(1.0f / (1.0f + std::exp((cutNm - wl) / slopeNm)), 0.0f, 1.0f);
    }
    return t;
}

void applyFilter(FilmLensConfig& lens, const std::string& filter) {
    if (filter == "none" || filter.empty()) {
        lens.filter_preset = WrattenFilterPreset::None;
    } else if (filter == "85b") {
        lens.filter_preset = WrattenFilterPreset::Wratten85B;
    } else if (filter == "80a") {
        lens.filter_preset = WrattenFilterPreset::Wratten80A;
    } else if (filter == "80b") {
        // 3400K -> 5500K cooling filter (slightly milder than 80A)
        lens.filter_preset = WrattenFilterPreset::CustomSpectrum;
        auto base = wrattenFilterTransmittance(WrattenFilterPreset::Wratten80A);
        for (size_t i = 0; i < kSpectralBands; ++i) {
            lens.custom_filter_trans[i] = std::pow(std::max(base[i], 1e-4f), 0.85f);
        }
    } else if (filter == "85") {
        // 5500K -> 3400K warming filter (slightly milder than 85B)
        lens.filter_preset = WrattenFilterPreset::CustomSpectrum;
        auto base = wrattenFilterTransmittance(WrattenFilterPreset::Wratten85B);
        for (size_t i = 0; i < kSpectralBands; ++i) {
            lens.custom_filter_trans[i] = std::pow(std::max(base[i], 1e-4f), 0.85f);
        }
    } else if (filter == "y8" || filter == "8y") {
        lens.filter_preset = WrattenFilterPreset::Wratten8Yellow;
    } else if (filter == "g11" || filter == "11g") {
        lens.filter_preset = WrattenFilterPreset::Wratten11Green;
    } else if (filter == "o15") {
        lens.filter_preset = WrattenFilterPreset::CustomSpectrum;
        lens.custom_filter_trans = cutFilterTransmittance(520.0f, 8.0f);
    } else if (filter == "o21") {
        lens.filter_preset = WrattenFilterPreset::CustomSpectrum;
        lens.custom_filter_trans = cutFilterTransmittance(550.0f, 8.0f);
    } else if (filter == "r25" || filter == "25a") {
        lens.filter_preset = WrattenFilterPreset::Wratten25Red;
    } else if (filter == "r29") {
        lens.filter_preset = WrattenFilterPreset::CustomSpectrum;
        lens.custom_filter_trans = cutFilterTransmittance(610.0f, 8.0f);
    }
}

} // namespace

int main(int argc, char** argv) {
    std::string packPath, shaderDir, priorPath, inputPath;
    std::string outSdrPpm, outSdrRgba, outHdrF16;
    std::string stockId = "portra400";
    std::string medium = "lab-scan";
    std::string printId = "";
    std::string filter = "none";
    std::string gamutStr = "srgb";
    float exposureEv = 0.0f;
    float printEv = 0.0f;
    float pushStops = 0.0f;
    float bloom = 0.0f;
    float bloomSigma = 10.0f;
    float hdrHeadroom = 0.0f;
    float hdrSpecularExpand = 0.8f;
    float hdrShoulder = 0.5f;
    float vcMagenta = 0.25f;
    float vcYellow = 0.25f;
    uint32_t frameSeed = 42u;
    bool autoExpose = false;
    bool enableGrain = true;
    bool enableHalation = true;
    bool enableMtf = true;
    bool enableDir = true;
    bool printToneGlobal = true;
    bool adaptMidgrey = false;
    bool normalizeClearBase = true;
    bool prewarmPipelines = false;
    float sdrShoulderKnee = 0.85f;
    float labScanLook = 1.0f;
    float digitalStyle = 3.0f;

    for (int i = 1; i < argc; ++i) {
        std::string_view a = argv[i];
        auto val = [&]() -> std::string {
            if (i + 1 >= argc) {
                std::cerr << "Missing value for " << a << "\n";
                std::exit(2);
            }
            return argv[++i];
        };
        if (a == "--pack") packPath = val();
        else if (a == "--shaders") shaderDir = val();
        else if (a == "--prior") priorPath = val();
        else if (a == "--input-rf32") inputPath = val();
        else if (a == "--out-sdr-ppm") outSdrPpm = val();
        else if (a == "--out-sdr-rgba") outSdrRgba = val();
        else if (a == "--out-hdr-f16") outHdrF16 = val();
        else if (a == "--stock") stockId = val();
        else if (a == "--medium") medium = val();
        else if (a == "--print") printId = val();
        else if (a == "--filter") filter = val();
        else if (a == "--gamut") gamutStr = val();
        else if (a == "--exposure") exposureEv = std::stof(val());
        else if (a == "--print-ev") printEv = std::stof(val());
        else if (a == "--push") pushStops = std::stof(val());
        else if (a == "--bloom") bloom = std::stof(val());
        else if (a == "--bloom-sigma") bloomSigma = std::stof(val());
        else if (a == "--hdr-headroom") hdrHeadroom = std::stof(val());
        else if (a == "--hdr-specular-expand") hdrSpecularExpand = std::stof(val());
        else if (a == "--hdr-shoulder") hdrShoulder = std::stof(val());
        else if (a == "--vc-magenta") vcMagenta = std::stof(val());
        else if (a == "--vc-yellow") vcYellow = std::stof(val());
        else if (a == "--seed") frameSeed = static_cast<uint32_t>(std::stoul(val()));
        else if (a == "--auto-expose") autoExpose = (std::stoi(val()) != 0);
        else if (a == "--grain") enableGrain = (std::stoi(val()) != 0);
        else if (a == "--halation") enableHalation = (std::stoi(val()) != 0);
        else if (a == "--mtf") enableMtf = (std::stoi(val()) != 0);
        else if (a == "--dir") enableDir = (std::stoi(val()) != 0);
        else if (a == "--print-tone") printToneGlobal = (std::stoi(val()) != 0);
        else if (a == "--adapt-midgrey") adaptMidgrey = (std::stoi(val()) != 0);
        else if (a == "--normalize-clear-base") normalizeClearBase = (std::stoi(val()) != 0);
        else if (a == "--sdr-shoulder-knee") sdrShoulderKnee = std::stof(val());
        else if (a == "--lab-scan-look") labScanLook = std::stof(val());
        else if (a == "--digital-style") digitalStyle = std::stof(val());
        else if (a == "--prewarm") prewarmPipelines = true;
        else {
            std::cerr << "Unknown arg: " << a << "\n";
            return 2;
        }
    }

    auto tBoot0 = std::chrono::steady_clock::now();
    auto pack = AssetPackView::loadFile(packPath);
    if (!pack) {
        std::cerr << "Failed to load pack: " << packPath << "\n";
        return 2;
    }
    auto dev = createVulkanDevice(shaderDir);
    if (!dev) {
        std::cerr << "Failed to create Vulkan device\n";
        return 2;
    }
    std::string gpuName = dev->deviceName();
    RenderContext ctx(std::move(dev), std::move(*pack));
    if (!priorPath.empty()) {
        auto prior = ReflectancePriorRPR1::loadFile(priorPath.c_str());
        if (prior) ctx.setReflectancePrior(std::move(prior));
    }
    if (prewarmPipelines && !ctx.prewarmAllPipelines(false)) {
        std::cerr << "Failed to prewarm pipelines\n";
        return 2;
    }
    auto tBoot1 = std::chrono::steady_clock::now();
    double initMs = std::chrono::duration<double, std::milli>(tBoot1 - tBoot0).count();

    uint32_t w = 0, h = 0;
    std::vector<float> scenePixels;
    if (!readRawRgba32f(inputPath, w, h, scenePixels)) {
        std::cerr << "Failed to read input RF32: " << inputPath << "\n";
        return 2;
    }

    auto tUp0 = std::chrono::steady_clock::now();
    auto inTex = ctx.device().createTexture({
        w, h, 1, PixelFormat::RGBA32Float, TextureDim::Tex2D,
        TextureUsage::Sampled | TextureUsage::CopyDst, "VogelInput"
    });
    if (!inTex.valid() || !ctx.device().uploadTexture2D(
            inTex,
            {reinterpret_cast<const uint8_t*>(scenePixels.data()), scenePixels.size() * sizeof(float)},
            w * 16u)) {
        std::cerr << "Failed to upload input texture\n";
        return 2;
    }
    auto tUp1 = std::chrono::steady_clock::now();
    double uploadMs = std::chrono::duration<double, std::milli>(tUp1 - tUp0).count();

    UnifiedGraphConfig cfg{};
    cfg.producer = ProducerKind::Simulate;
    cfg.simulate.stock_id = stockId;
    cfg.simulate.exposure_ev = exposureEv;
    cfg.simulate.push_pull_stops = pushStops;
    cfg.simulate.enable_grain = enableGrain;
    cfg.simulate.enable_halation = enableHalation;
    cfg.simulate.enable_mtf = enableMtf;
    cfg.simulate.enable_dir = enableDir;
    cfg.simulate.frame_seed = frameSeed;
    cfg.auto_expose = autoExpose;
    cfg.lens.bloom_strength = bloom;
    cfg.lens.bloom_sigma_px = (bloomSigma > 0.0f) ? bloomSigma : 10.0f;
    applyFilter(cfg.lens, filter);

    if (medium == "direct") {
        cfg.medium = SessionMediumKind::DirectView;
        cfg.direct_view.exposure_gain_ev = printEv;
        cfg.direct_view.adapt_to_midgrey = adaptMidgrey;
        cfg.direct_view.normalize_to_clear_base = normalizeClearBase;
    } else if (medium == "digital") {
        cfg.medium = SessionMediumKind::DigitalOutput;
        cfg.digital_output.exposure_ev = printEv;
        cfg.digital_output.style = static_cast<DigitalReferenceStyle>(static_cast<uint32_t>(digitalStyle));
    } else if (medium == "lab-scan") {
        cfg.medium = SessionMediumKind::LabScan;
        cfg.scan_print.exposure_ev = printEv;
        cfg.scan_print.lab_scan_look = labScanLook;
    } else if (medium == "print") {
        cfg.medium = SessionMediumKind::TransmissionPrint;
        cfg.transmission_print.print_id = printId.empty() ? "vision-2383" : printId;
        cfg.transmission_print.print_exposure_ev = printEv;
    } else if (medium == "ra4") {
        cfg.medium = SessionMediumKind::ReflectionPaperColor;
        cfg.paper_color.paper_id = printId.empty() ? "endura-premier" : printId;
        cfg.paper_color.exposure_ev = printEv;
    } else if (medium == "vc") {
        cfg.medium = SessionMediumKind::ReflectionPaperVC;
        cfg.paper_vc.paper_id = printId.empty() ? "vc_bw_multigrade" : printId;
        VcEnlargerPassConfig pass{};
        pass.enlarger_kelvin = 3200.0f;
        pass.exposure_stops = printEv;
        pass.filter_transmittance = vcFilterTransmittance(vcMagenta, vcYellow);
        cfg.vc_passes.push_back(pass);
    } else {
        std::cerr << "Unknown medium: " << medium << "\n";
        return 2;
    }

    if (printToneGlobal && medium != "direct" && medium != "vc") {
        cfg.print_tone.mode = PrintToneMode::Global;
    }

    DisplayGamut gmt = DisplayGamut::SRGB;
    if (gamutStr == "p3") gmt = DisplayGamut::DisplayP3;
    else if (gamutStr == "rec2020") gmt = DisplayGamut::Rec2020;

    StillSession still(ctx, 1024);

    double sdrWallMs = 0.0, sdrGpuMs = 0.0, sdrReadMs = 0.0;
    float solvedEv = 0.0f;
    if (!outSdrPpm.empty() || !outSdrRgba.empty()) {
        cfg.display.gamut = gmt;
        cfg.display.transfer = DisplayTransfer::SRGB;
        cfg.display.delivery_intent = printToneGlobal ? DisplayDeliveryIntent::SDRBounded : DisplayDeliveryIntent::Legacy;
        cfg.display.shoulder_knee = sdrShoulderKnee;
        cfg.display.hdr_headroom_stops = 0.0f;

        auto sdrTex = ctx.device().createTexture({
            w, h, 1, PixelFormat::RGBA8Unorm, TextureDim::Tex2D,
            TextureUsage::RenderTarget | TextureUsage::CopySrc, "VogelSdrOut"
        });
        auto t0 = std::chrono::steady_clock::now();
        auto rr = still.render(inTex, 0xABCDEF01ull, cfg, sdrTex);
        auto t1 = std::chrono::steady_clock::now();
        if (!rr.ok) {
            std::cerr << "SDR render failed: " << rr.error << "\n";
            return 1;
        }
        sdrWallMs = std::chrono::duration<double, std::milli>(t1 - t0).count();
        sdrGpuMs = rr.total_gpu_ms;
        solvedEv = rr.solved_exposure_ev;

        std::vector<uint8_t> rgba(static_cast<size_t>(w) * h * 4u);
        auto tr0 = std::chrono::steady_clock::now();
        if (!ctx.device().readbackTexture2D(sdrTex, rgba, w * 4u)) {
            std::cerr << "SDR readback failed\n";
            return 1;
        }
        auto tr1 = std::chrono::steady_clock::now();
        sdrReadMs = std::chrono::duration<double, std::milli>(tr1 - tr0).count();
        ctx.device().destroyTexture(sdrTex);

        if (!outSdrPpm.empty() && !writePpm8(outSdrPpm, w, h, rgba)) {
            std::cerr << "Failed to write SDR PPM\n";
            return 2;
        }
        if (!outSdrRgba.empty() && !writeRawFile(outSdrRgba, rgba.data(), rgba.size())) {
            std::cerr << "Failed to write SDR RGBA\n";
            return 2;
        }
    }

    double hdrWallMs = 0.0, hdrGpuMs = 0.0, hdrReadMs = 0.0;
    bool hdrCacheHit = false;
    if (!outHdrF16.empty() && hdrHeadroom > 0.0f) {
        cfg.display.gamut = gmt;
        cfg.display.transfer = DisplayTransfer::Linear;
        cfg.display.delivery_intent = DisplayDeliveryIntent::HDR;
        cfg.display.hdr_headroom_stops = hdrHeadroom;
        cfg.display.hdr_specular_expand = hdrSpecularExpand;
        cfg.display.hdr_shoulder = hdrShoulder;

        auto hdrTex = ctx.device().createTexture({
            w, h, 1, PixelFormat::RGBA16Float, TextureDim::Tex2D,
            TextureUsage::RenderTarget | TextureUsage::CopySrc, "VogelHdrOut"
        });
        auto t0 = std::chrono::steady_clock::now();
        auto rr = still.render(inTex, 0xABCDEF01ull, cfg, hdrTex);
        auto t1 = std::chrono::steady_clock::now();
        if (!rr.ok) {
            std::cerr << "HDR render failed: " << rr.error << "\n";
            return 1;
        }
        hdrWallMs = std::chrono::duration<double, std::milli>(t1 - t0).count();
        hdrGpuMs = rr.total_gpu_ms;
        hdrCacheHit = rr.developed_cache_hit;

        std::vector<uint8_t> raw(static_cast<size_t>(w) * h * 8u);
        auto tr0 = std::chrono::steady_clock::now();
        if (!ctx.device().readbackTexture2D(hdrTex, raw, w * 8u)) {
            std::cerr << "HDR readback failed\n";
            return 1;
        }
        auto tr1 = std::chrono::steady_clock::now();
        hdrReadMs = std::chrono::duration<double, std::milli>(tr1 - tr0).count();
        ctx.device().destroyTexture(hdrTex);

        if (!writeRawFile(outHdrF16, raw.data(), raw.size())) {
            std::cerr << "Failed to write HDR F16\n";
            return 2;
        }
    }

    ctx.device().destroyTexture(inTex);
    std::printf(
        "{\"ok\":true,\"gpu\":\"%s\",\"w\":%u,\"h\":%u,\"stock\":\"%s\",\"medium\":\"%s\","
        "\"init_ms\":%.2f,\"upload_ms\":%.2f,\"sdr_wall_ms\":%.2f,\"sdr_gpu_ms\":%.2f,\"sdr_read_ms\":%.2f,"
        "\"hdr_wall_ms\":%.2f,\"hdr_gpu_ms\":%.2f,\"hdr_read_ms\":%.2f,\"hdr_cache_hit\":%s,\"solved_ev\":%.4f}\n",
        gpuName.c_str(), w, h, stockId.c_str(), medium.c_str(),
        initMs, uploadMs, sdrWallMs, sdrGpuMs, sdrReadMs,
        hdrWallMs, hdrGpuMs, hdrReadMs, hdrCacheHit ? "true" : "false", solvedEv
    );
    return 0;
}
