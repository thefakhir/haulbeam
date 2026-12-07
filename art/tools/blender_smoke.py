"""Headless smoke test for Blender: cube + emissive Principled BSDF -> GLB + Cycles CPU PNG.

Usage:
  art/tools/blender/blender --background --factory-startup --python art/tools/blender_smoke.py -- OUT_DIR
"""
import os
import sys
import time

import bpy

argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
out_dir = os.path.abspath(argv[0] if argv else ".")
os.makedirs(out_dir, exist_ok=True)

# Empty scene
bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene

# Cube with a Principled BSDF that also emits
bpy.ops.mesh.primitive_cube_add(size=2)
cube = bpy.context.active_object
cube.rotation_euler = (0.4, 0.0, 0.7)
mat = bpy.data.materials.new("HaulbeamSmoke")
bsdf = mat.node_tree.nodes["Principled BSDF"]
bsdf.inputs["Base Color"].default_value = (0.10, 0.12, 0.16, 1.0)
bsdf.inputs["Metallic"].default_value = 0.6
bsdf.inputs["Roughness"].default_value = 0.35
bsdf.inputs["Emission Color"].default_value = (1.0, 0.55, 0.1, 1.0)
bsdf.inputs["Emission Strength"].default_value = 1.0  # >1 clips to yellow-white under Standard
cube.data.materials.append(mat)

# Ground, light, camera, world
bpy.ops.mesh.primitive_plane_add(size=20, location=(0, 0, -1.5))
bpy.ops.object.light_add(type="AREA", location=(3, -3, 5))
light = bpy.context.active_object
light.data.energy = 300
light.data.size = 4
bpy.ops.object.camera_add(location=(5, -5, 3.5))
cam = bpy.context.active_object
track = cam.constraints.new("TRACK_TO")
track.target = cube
scene.camera = cam
world = bpy.data.worlds.new("World")
scene.world = world
world.node_tree.nodes["Background"].inputs["Color"].default_value = (0.02, 0.03, 0.06, 1)

# GLB export (only the cube)
bpy.ops.object.select_all(action="DESELECT")
cube.select_set(True)
glb = os.path.join(out_dir, "smoke_cube.glb")
bpy.ops.export_scene.gltf(filepath=glb, export_format="GLB", use_selection=True)
print("GLB_OK", glb, os.path.getsize(glb))

# Cycles on CPU, low samples + denoise
scene.render.engine = "CYCLES"
scene.cycles.device = "CPU"
scene.cycles.samples = 32
scene.cycles.use_denoising = True
try:
    scene.cycles.denoiser = "OPENIMAGEDENOISE"
except TypeError:
    pass
scene.render.resolution_x = 512
scene.render.resolution_y = 512
scene.render.resolution_percentage = 100
scene.render.film_transparent = False
# "Standard" keeps assigned colours close to their sRGB values (AgX, the default, desaturates brights)
scene.view_settings.view_transform = "Standard"
scene.render.image_settings.file_format = "PNG"
png = os.path.join(out_dir, "smoke_cube.png")
scene.render.filepath = png
t0 = time.time()
bpy.ops.render.render(write_still=True)
print("RENDER_OK", png, "seconds=%.1f" % (time.time() - t0), "threads=%d" % scene.render.threads,
      "denoise=%s" % scene.cycles.use_denoising, "denoiser=%s" % scene.cycles.denoiser,
      "view=%s" % scene.view_settings.view_transform)
