"""Run in Blender background mode from the CanineMirror directory."""
from pathlib import Path
import re
import struct
import gzip
import bpy
import numpy as np

project = Path(__file__).resolve().parent.parent
assets = project / 'Assets/Bino/Masculine Canine Revamped'
scene = (assets / 'Masculine Canine Revamped.unity').read_text(encoding='utf-8')
assert 'value: Masculine Canine Revamped Mohawk Tail2' in scene
def scene_weights(renderer):
    pattern = rf'target: {{fileID: {renderer},[^\n]*\s+propertyPath: m_BlendShapeWeights.Array.data\[(\d+)\]\s+value: ([-.0-9]+)'
    return {int(i): float(value) / 100 for i, value in re.findall(pattern, scene) if float(value)}

weights = {'Body': scene_weights(6707782354581177196),
           'Underwear': scene_weights(2696340308027585752)}
assert len(weights['Body']) == 8 and weights['Underwear'][0] == 1

for name in ('RounderWinterpaw', 'MohawkHair', 'Tail2', 'Underwear'):
    bpy.ops.import_scene.fbx(filepath=str(assets / 'Geo' / (name + '.fbx')))

meshes = ['Body', 'Props', 'MohawkHair', 'Tail2', 'Underwear']
bone_indices = {}
bone_records = []

def coordinates(vector):
    # Blender Z-up to the web rig's Y-up, with the dog's nose toward +Z.
    return (-vector.x, vector.z, -vector.y)

for name in meshes:
    armature = bpy.data.objects[name].find_armature()
    for bone in armature.data.bones:
        if bone.name in bone_indices:
            continue
        parent = bone_indices[bone.parent.name] if bone.parent else -1
        bone_indices[bone.name] = len(bone_records)
        bone_records.append((bone.name, parent, coordinates(armature.matrix_world @ bone.head_local)))

def write_name(file, name):
    data = name.encode()
    file.write(struct.pack('<B', len(data)) + data)

def write_mesh(file, name):
    obj = bpy.data.objects[name]
    mesh = obj.data
    mesh.calc_loop_triangles()
    keys = mesh.shape_keys.key_blocks
    base = np.array([coordinates(obj.matrix_world @ v.co) for v in mesh.vertices])
    # Store the original bind mesh and the scene's default weights separately.
    # This also keeps the clothing and body controls independently adjustable.
    reference = np.empty(len(base)*3, dtype=np.float32)
    keys[0].data.foreach_get('co', reference)
    linear = np.array(obj.matrix_world.to_3x3())
    skin = []
    for vertex in mesh.vertices:
        pairs = sorted(((item.weight, bone_indices[obj.vertex_groups[item.group].name])
                        for item in vertex.groups if item.weight > 0), reverse=True)[:4]
        total = sum(weight for weight, _ in pairs)
        assert total > 0, (name, vertex.index)
        pairs += [(0, 0)] * (4 - len(pairs))
        skin.append(([i for _, i in pairs], [w / total for w, _ in pairs]))

    textures = {
        'Body': ['BodyMaterial_Base_color', 'BodyMaterial_Base_color', 'T_BlueEyes_BC',
                 'PropsMaterial_Base_color', None],
        'Props': ['PropsMaterial_Base_color'],
        'MohawkHair': ['T_Gray_Mohawk_BC'],
        'Tail2': ['Tail2Material_Base_color'],
        'Underwear': ['T_Latex_BC']
    }
    groups = {}
    vertices = {}
    uv = mesh.uv_layers.active.data
    for triangle in mesh.loop_triangles:
        texture = textures[name][triangle.material_index]
        if texture is None:  # Transparent Unity eye gloss pass
            continue
        indices = groups.setdefault(texture, [])
        for loop in reversed(triangle.loops):
            vertex = mesh.loops[loop].vertex_index
            pair = (vertex, *uv[loop].uv)
            indices.append(vertices.setdefault(pair, len(vertices)))
    assert len(vertices) < 65536
    print(name, len(vertices), {k:len(v)//3 for k,v in groups.items()})
    write_name(file, name)
    file.write(struct.pack('<i', len(vertices)))
    for vertex, u, v in vertices:
        ids, values = skin[vertex]
        file.write(struct.pack('<5f4H4f', *base[vertex], u, v, *ids, *values))
    file.write(struct.pack('<i', len(groups)))
    for texture, indices in groups.items():
        write_name(file, texture)
        file.write(struct.pack('<i', len(indices)))
        file.write(np.array(indices, dtype='<u2').tobytes())
    file.write(struct.pack('<i', len(keys)-1))
    source = np.array([v[0] for v in vertices])
    coordinates_buffer = np.empty_like(reference)
    for index, key in enumerate(list(keys)[1:]):
        key.data.foreach_get('co', coordinates_buffer)
        delta = (coordinates_buffer-reference).reshape(-1, 3) @ linear.T
        offsets = delta[source][:, [0, 2, 1]] * [-1, 1, -1]
        changed = np.flatnonzero(np.any(offsets != 0, axis=1))
        write_name(file, key.name)
        default = weights.get(name, {}).get(index, 0)
        file.write(struct.pack('<fi', default, len(changed)))
        records = np.empty(len(changed), dtype=[('index', '<u2'), ('delta', '<f4', 3)])
        records['index'] = changed
        records['delta'] = offsets[changed]
        file.write(records.tobytes())
    print(name, len(keys)-1, 'blend shapes')

with gzip.GzipFile(filename='', fileobj=(project / 'CanineMirror/canine.bin').open('wb'),
                   mode='wb', compresslevel=6, mtime=0) as output:
    output.write(b'CM07')
    output.write(struct.pack('<i', len(bone_records)))
    for name, parent, position in bone_records:
        write_name(output, name)
        output.write(struct.pack('<i3f', parent, *position))
    output.write(struct.pack('<i', len(meshes)))
    for name in meshes:
        write_mesh(output, name)
