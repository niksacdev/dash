"""Rebuild original synthetic automotive inspection fixtures with NumPy and Pillow."""

import argparse
from pathlib import Path
import subprocess

import numpy as np
from PIL import Image, ImageDraw, ImageFilter

HERE = Path(__file__).resolve().parent
WIDTH, HEIGHT = 1152, 704
Y, X = np.mgrid[0:HEIGHT, 0:WIDTH].astype(np.float32)


def smooth(value):
    clipped = np.clip(value, 0, 1)
    return clipped * clipped * (3 - 2 * clipped)


def band(value, middle, half_width, softness):
    return smooth((half_width + softness - np.abs(value - middle)) / (2 * softness))


def elliptical(x, y, rx, ry):
    return np.exp(-((X - x) / rx) ** 2 - ((Y - y) / ry) ** 2)


def layer(base, color, weight):
    alpha = np.clip(weight, 0, 1)[..., None]
    return base * (1 - alpha) + color * alpha


def image(rgb):
    return Image.fromarray(np.uint8(np.clip(rgb, 0, 255)))


def door_surface(case_number, shift=0):
    """Shade a smooth stamped panel under fixed strip lights with a moving reflection angle."""
    rng = np.random.default_rng(8092)
    grain = rng.normal(0, 0.65, X.shape)
    belt = 174 - 0.040 * X + 0.000012 * (X - 510) ** 2
    local_y = Y - belt
    # A shoulder bead, a broad crown, a lower swage and the handle's finger bowl.
    depth = (45 * np.exp(-((local_y - 201) / 327) ** 2)
             + 3.3 * np.tanh((local_y - 63) / 13)
             - 7.5 * np.tanh((local_y - 409 + 0.035 * X) / 10)
             - 14 * elliptical(907, 247, 79, 29))
    if case_number == 1:
        # A shallow off-axis depression continuously changes the reflected lamp normals.
        dent_y = Y - 397 + (X - 331) * 0.15
        depth -= 11 * np.exp(-((X - 331) / 82) ** 2 - (dent_y / 57) ** 2)
    if case_number == 2:
        # One sagging patch feeds a narrow track ending in a rounded bead.
        t = np.clip((Y - 343) / 94, 0, 1)
        run_x = 800 + 2 * t - 4 * np.sin(t * np.pi)
        radius = 6.1 + 13 * (1 - t) ** 4
        patch = elliptical(798, 349, 33, 10)
        stem = np.exp(-((X - run_x) / radius) ** 2) * smooth((Y - 337) / 19) * smooth((445 - Y) / 12)
        drop = elliptical(802, 437, 7.7, 9.8)
        wet = 0.47 * patch + 0.67 * stem + 0.95 * drop
        depth += wet
    dy, dx = np.gradient(depth)
    # Project the studio environment into surface-normal space. Flat and marked areas
    # share the same strip field, so any localized bend travels with the metal.
    env = local_y + 0.045 * X + 410 * dy + 116 * dx + shift
    longitudinal = X + 410 * dx + 32 * dy
    light = 0.86 + 0.22 * np.cos((local_y - 115) / 145) + 0.10 * np.sin(X / 830)
    paint = np.array([66, 102, 118]) * light[..., None]
    paint += (grain * 0.9 + 1.5 * np.sin(X / 157 + Y / 200))[..., None]
    paint = layer(paint, np.array([22, 43, 56]), band(env, 118, 24, 12) * 0.44)
    paint = layer(paint, np.array([210, 220, 215]), band(env, 47, 38, 12) * 0.42)
    paint = layer(paint, np.array([24, 45, 58]), band(env, 257, 62, 18) * 0.39)
    paint = layer(paint, np.array([201, 217, 221]), band(env, 426, 48, 18) * 0.31)
    # Shallow-angle reflected light rails and a diffuse neighbouring bay illuminate the finish.
    for position, half_width, amount in [(177, 4, 0.78), (191, 2.5, 0.58), (216, 6, 0.48)]:
        key = band(env, position, half_width, 2.5)
        edges = 0.54 + 0.46 * smooth((longitudinal + 90) / 200)
        paint = layer(paint, np.array([222, 233, 229]), key * edges * amount)
    paint = layer(paint, np.array([216, 224, 212]), band(env, 353, 6.5, 4.2) * 0.41)
    paint += (2 * grain + rng.normal(0, 0.45, X.shape))[..., None]
    if case_number == 2:
        # Wet clear coat has a tighter surface highlight than the surrounding finish.
        # Paint in the bead is deeper and darker under the same inspection lights.
        uptake = np.clip(0.52 * stem + 0.75 * drop + 0.18 * patch, 0, 0.87)
        paint = layer(paint, [29, 57, 67], uptake)
        wet_dy, wet_dx = np.gradient(wet)
        paint = layer(paint, [172, 200, 208], np.maximum(wet_dx + 0.32 * wet_dy, 0) * 5.4)
        paint = layer(paint, [23, 42, 50], np.maximum(-wet_dx - 0.32 * wet_dy, 0) * 4.3)
    # The handle's recess reflects the roof; the manufactured bar casts a contact shadow.
    cup = ((X - 908) / 76) ** 2 + ((Y - 247) / 24) ** 2
    paint = layer(paint, np.array([20, 32, 37]), np.exp(-cup * 1.7) * 0.59)
    handle_x = np.clip(X - 836, 0, 144)
    handle_y = 237 + 0.022 * handle_x - 3 * np.sin(handle_x / 144 * np.pi)
    reach = np.maximum(np.maximum(843 - X, X - 969), 0)
    silhouette = np.sqrt((reach / 10) ** 2 + ((Y - handle_y) / 8) ** 2)
    shadow = np.sqrt((reach / 13) ** 2 + ((Y - handle_y - 9) / 9) ** 2)
    paint = layer(paint, np.array([13, 25, 29]), smooth((1.5 - shadow) / 1.0) * 0.86)
    handle = np.broadcast_to(np.array([58, 87, 99]), paint.shape).copy().astype(float)
    handle += (48 * np.exp(-((Y - handle_y + 3.3) / 2.1) ** 2)
               - 31 * smooth((Y - handle_y - 1) / 6))[..., None]
    handle = layer(handle, [25, 41, 47], band(X, 956, 0.70, 0.46) * 0.8)
    paint = layer(paint, handle, smooth((1.10 - silhouette) / 0.18))
    # Door-to-pillar gaps follow one curving continuous production outline.
    left_edge = 54 + 0.00013 * (Y - 185) ** 2 - 0.055 * (Y - 185)
    right_edge = 1092 - 0.047 * (Y - 168) - 0.00017 * np.maximum(Y - 440, 0) ** 2
    for edge in (left_edge, right_edge):
        paint = layer(paint, [168, 186, 187], band(X, edge - 4.5, 1.8, 0.9) * 0.49)
        paint = layer(paint, [14, 26, 30], band(X, edge, 2.5, 0.8) * 0.93)
        paint = layer(paint, [33, 51, 62], band(X, edge + 3.9, 1.2, 0.7) * 0.72)
    paint = layer(paint, [17, 28, 32], smooth((local_y - 485) / 27) * 0.48)
    frame = image(paint)
    if case_number == 1:
        # A single visible broken clear-coat score, with a dull bevel and a tapering end.
        mask = Image.new("L", frame.size)
        draw = ImageDraw.Draw(mask)
        for i in range(112):
            t = i / 111
            px = 704 + i
            py = 458 - 56 * t - 5 * np.sin(np.pi * t) + 0.42 * np.sin(i / 7)
            draw.line((px, py, px + 1, py - 0.65), fill=int(50 + 166 * np.sin(np.pi * t) ** 0.55),
                      width=2 if 0.10 < t < 0.85 else 1)
        blur = mask.filter(ImageFilter.GaussianBlur(0.5))
        under = Image.new("L", frame.size)
        under.paste(blur, (0, 2))
        frame.paste((32, 48, 52), (0, 0), under)
        frame.paste((231, 228, 210), (0, 0), blur)
    return frame, belt


def add_window(frame, belt):
    # Behind tinted glass, softly resolved seat headrests and pillars anchor the part
    # in a vehicle. Long overhead fixtures appear as continuous reflected bands.
    bg = image(np.stack([40 + Y / 18 + X / 170, 53 + Y / 22 + X / 165,
                         60 + Y / 20 + X / 155], axis=2))
    interior = ImageDraw.Draw(bg)
    interior.polygon([(135, 164), (195, 124), (306, 111), (344, 164)], fill=(35, 44, 46))
    interior.rounded_rectangle((225, 62, 304, 142), radius=18, fill=(50, 56, 53))
    interior.line((239, 125, 238, 159), fill=(44, 48, 49), width=6)
    interior.line((290, 124, 289, 160), fill=(44, 48, 49), width=6)
    interior.rounded_rectangle((755, -13, 873, 82), radius=21, fill=(43, 47, 47))
    interior.polygon([(657, 146), (722, 73), (771, 62), (827, 65), (909, 140)], fill=(37, 44, 43))
    interior.polygon([(457, 0), (467, 0), (551, 175), (540, 175)], fill=(32, 46, 51))
    rgb = np.asarray(bg.filter(ImageFilter.GaussianBlur(3))).astype(float)
    glass_light = X + 0.44 * Y
    for pos in (91, 108, 475, 493, 718):
        rgb = layer(rgb, [150, 178, 189], band(glass_light, pos, 3.7, 2.8) * 0.32)
    rgb = layer(rgb, [155, 166, 160], band(Y + 0.035 * X, 51, 5.7, 3) * 0.26)
    left = 29 + 0.98 * (174 - Y)
    right = 1106 - 0.32 * (157 - Y)
    pillar = np.maximum(smooth((left - X) / 2), smooth((X - right + 29) / 2))
    roof_gloss = 19 + 8 * np.cos((X + Y * 0.4) / 62)
    rgb = layer(rgb, np.stack((roof_gloss, roof_gloss + 5, roof_gloss + 6), axis=2), pillar)
    rgb = layer(rgb, [98, 118, 128], band(X, left - 4, 2, 1.5) * 0.45)
    opening = smooth((belt - Y) / 1.8)
    combined = layer(np.asarray(frame), rgb, opening)
    combined = layer(combined, [20, 30, 35], band(Y, belt - 5, 4.4, 1.0) * 0.97)
    combined = layer(combined, [166, 179, 184], band(Y, belt + 2, 1.9, 0.8) * 0.86)
    return image(combined)


def mask_right_half(frame):
    # A folded protective sheet hangs in front of the entire right inspection zone.
    # Its folds and clipped glare belong to the foreground, not to the painted surface.
    rng = np.random.default_rng(271)
    edge = 566 + 3.5 * np.sin(Y / 40) + 1.8 * np.cos(Y / 14)
    fold = X + 0.08 * Y + 7 * np.sin(Y / 142)
    shade = (6 * np.sin(fold / 49) + 13 * np.cos(fold / 116)
             + 13 * np.exp(-((fold - 766) / 15) ** 2) - 15 * np.exp(-((fold - 779) / 13) ** 2)
             - 13 * np.exp(-((fold - 1002) / 11) ** 2) + rng.normal(0, 1.4, X.shape))
    sheet = np.stack([194 + shade, 175 + shade, 143 + shade], axis=2)
    base = layer(np.asarray(frame), [29, 36, 39], smooth((X - edge + 24) / 24) * 0.55)
    base = layer(base, sheet, smooth((X - edge) / 1.3))
    return image(base)


def render(case_number, shift=0):
    frame, belt = door_surface(case_number, shift)
    frame = add_window(frame, belt)
    return mask_right_half(frame) if case_number == 4 else frame


def render_clip():
    """Sweep only the light bank across the stationary second panel."""
    destination = HERE / "panel-02.webm"
    command = [
        "ffmpeg", "-nostdin", "-hide_banner", "-loglevel", "error", "-y",
        "-f", "rawvideo", "-pixel_format", "rgb24", "-video_size", f"{WIDTH}x{HEIGHT}",
        "-framerate", "12", "-i", "pipe:0", "-an", "-c:v", "libvpx-vp9",
        "-pix_fmt", "yuv420p", "-crf", "19", "-b:v", "0", "-threads", "2",
        "-map_metadata", "-1", str(destination),
    ]
    with subprocess.Popen(command, stdin=subprocess.PIPE) as encoder:
        for frame_number in range(24):
            angle = 17 * np.sin(2 * np.pi * frame_number / 24)
            encoder.stdin.write(render(2, angle).tobytes())
        encoder.stdin.close()
        if encoder.wait():
            raise RuntimeError("Could not encode the panel sweep.")


def extract_samples():
    """Decode the quarter-duration samples from the released video, in presentation order."""
    destination = HERE / "sample-frames"
    destination.mkdir(exist_ok=True)
    for milliseconds in (0, 500, 1000, 1500):
        subprocess.run([
            "ffmpeg", "-nostdin", "-hide_banner", "-loglevel", "error", "-y",
            "-i", str(HERE / "panel-02.webm"), "-ss", f"{milliseconds / 1000:.3f}",
            "-frames:v", "1", "-pix_fmt", "rgb24", "-map_metadata", "-1",
            "-update", "1", str(destination / f"panel-02-{milliseconds:04}ms.png"),
        ], check=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--clip", action="store_true", help="also encode the panel-02 WebM and extract its four samples")
    args = parser.parse_args()
    for number in range(1, 5):
        render(number).save(HERE / f"panel-{number:02}.png", optimize=True)
    if args.clip:
        render_clip()
        extract_samples()
