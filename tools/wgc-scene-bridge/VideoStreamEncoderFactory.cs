// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Obsidian Prism Contributors (https://github.com/RMvdesi/obsidian-prism)
// Ported from RMvdesi/obsidian-prism tools/wgc-scene-bridge (GPL-3.0-only).

using System;

namespace ObsidianPrism.WgcBridge;

internal static class VideoStreamEncoderFactory
{
    public static IVideoStreamEncoder Create(
        ICaptureSource captureSource,
        string ffmpegPath,
        string preferredEncoder,
        int width,
        int height,
        int fps)
    {
        if (!string.Equals(preferredEncoder, "libx264", StringComparison.OrdinalIgnoreCase))
        {
            return new MediaFoundationEncoder(
                captureSource,
                ffmpegPath,
                preferredEncoder,
                width,
                height,
                fps);
        }

        return new H264StreamEncoder(ffmpegPath, preferredEncoder, width, height, fps);
    }
}
