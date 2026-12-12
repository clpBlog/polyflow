"""Bake the directional fur material from an original grey macro image, using Blender's Python.

blender --background --python tools/bake_pet_coat.py -- source.png coat-short.webp
RGB carry fibre luminance, relief and pile height. Alpha carries the broader locks.
For an untiled shoulder-to-hip reflectance map, add --saddle before the source.
"""
from pathlib import Path
import sys

import bpy
import numpy as np


def box_blur(field, radius):
    """A periodic, separable box filter keeps the edges tileable."""
    for axis in (0, 1):
        rows = np.moveaxis(field, axis, 0)
        padded = np.pad(rows, ((radius, radius), (0, 0)), mode="wrap")
        sums = np.pad(padded.cumsum(axis=0, dtype=np.float64), ((1, 0), (0, 0)))
        width = 2 * radius + 1
        field = np.moveaxis((sums[width:] - sums[:-width]) / width, 0, axis)
    return field


def bake(source, target):
    image = bpy.data.images.load(str(source))
    image.colorspace_settings.name = "Non-Color"
    if image.size[0] != image.size[1]:
        raise ValueError("The fur source must be a square patch with the nap along the X axis.")
    size = min(1024, image.size[0])
    image.scale(size, size)
    pixels = np.empty(size * size * 4, dtype=np.float32)
    image.pixels.foreach_get(pixels)
    lum = pixels.reshape(size, size, 4)[::-1, :, 0]
    overlap = round(size / 14)
    side = size - overlap
    fade = np.arange(overlap, dtype=np.float32) / overlap
    fade = fade * fade * (3 - 2 * fade)
    tile = lum[:, :side].copy()
    tile[:, :overlap] = tile[:, :overlap] * fade + lum[:, side:] * (1 - fade)
    tile[:overlap] = tile[:overlap] * fade[:, None] + tile[side:] * (1 - fade[:, None])
    tile = tile[:side]
    fine = box_blur(tile, max(2, round(side * .006)))
    broad = box_blur(fine, max(8, round(side * .038)))
    gain = min(2.6, .19 / max(.055, np.sqrt(np.mean((tile - broad) ** 2))))
    fibre = (tile - fine) * gain
    lock = (fine - broad) * gain
    channels = np.stack((.49 + 1.18 * fibre + .68 * lock, .46 + .97 * fibre,
                         .50 + 1.24 * fibre + .78 * lock, .48 + .97 * lock), axis=2)
    channels = np.clip(channels, 0, 1)
    packed = bpy.data.images.new("Coat material channels", width=side, height=side, alpha=True)
    packed.colorspace_settings.name = "Non-Color"
    packed.alpha_mode = "CHANNEL_PACKED"
    packed.pixels.foreach_set(np.ascontiguousarray(channels[::-1], dtype=np.float32).ravel())
    scene = bpy.context.scene
    scene.view_settings.view_transform = "Raw"
    scene.render.image_settings.file_format = "WEBP"
    scene.render.image_settings.quality = 97
    scene.render.image_settings.color_mode = "RGBA"
    packed.save_render(str(target), scene=scene)
    # Packed RGB is data, including at pixels with low alpha. Catch accidental premultiplication.
    check = bpy.data.images.load(str(target), check_existing=False)
    check.colorspace_settings.name = "Non-Color"
    check.alpha_mode = "CHANNEL_PACKED"
    decoded = np.empty(channels.size, dtype=np.float32)
    check.pixels.foreach_get(decoded)
    error = np.sqrt(np.mean((channels - decoded.reshape(channels.shape)[::-1]) ** 2, axis=(0, 1)))
    print("Per-channel round-trip error", error)
    if np.max(error) > .050:
        raise ValueError("Material channels changed during encoding")


def bake_saddle(source, target):
    """Keep the photographed coat's contrast over the entire back, including its broad sheen."""
    image = bpy.data.images.load(str(source))
    image.colorspace_settings.name = "Non-Color"
    w, h = image.size
    values = np.empty(w*h*4, np.float32)
    image.pixels.foreach_get(values)
    rgb = values.reshape(h,w,4)[:,:,:3]
    luminance = rgb @ np.array([.2126,.7152,.0722], dtype=np.float32)
    gain = np.log2((luminance+.012)/(np.median(luminance)+.012))
    # Preserve the whole range of the photographic highlight. Broad reflected
    # light and local strands can then be weighted independently for pale coats.
    pad = 42
    extended = np.pad(gain,pad,mode="reflect")
    broad = box_blur(box_blur(extended,18),12)[pad:-pad,pad:-pad]
    rgba = np.ones((h,w,4),np.float32)
    rgba[:,:,0] = np.clip(.5+.145*broad,.012,.988)
    rgba[:,:,1] = np.clip(.5+.25*(gain-broad),.012,.988)
    rgba[:,:,2] = rgba[:,:,1]
    packed = bpy.data.images.new("Dorsal reflectance", width=w, height=h, alpha=False)
    packed.colorspace_settings.name = "Non-Color"
    packed.pixels.foreach_set(rgba.ravel())
    scene = bpy.context.scene
    scene.view_settings.view_transform = "Raw"
    scene.render.image_settings.file_format = "WEBP"
    scene.render.image_settings.quality = 96
    scene.render.image_settings.color_mode = "RGB"
    packed.save_render(str(target), scene=scene)


if __name__ == "__main__":
    args = sys.argv[sys.argv.index("--") + 1:]
    job = bake_saddle if args[0] == "--saddle" else bake
    source, target = args[-2:]
    job(Path(source).resolve(), Path(target).resolve())
