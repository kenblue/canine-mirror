"""Prepare the Unity material textures for the web renderer with Pillow."""
from pathlib import Path
from PIL import Image

output = Path(__file__).resolve().parent
project = output.parent
materials = project / 'Assets/body/MasculineCanine/Materials'
sources = {
    'Tail2Material_Base_color': materials / 'Tails/Tail2Material_Base_color.png',
    'T_Latex_BC': project / 'Assets/Boxers/PC/Materials/Textures/T_Latex_BC.png',
    'TattooMask': materials / 'Body/wolf tattoo.png',
    'GoldMatcap': project / 'Packages/com.poiyomi.toon/_PoiyomiShaders/Textures/Matcaps/T_Matcap_MC (27).png'
}
for name, path in sources.items():
    with Image.open(path) as original:
        image = original.getchannel('R') if name == 'TattooMask' else original.convert('RGB')
        image.thumbnail((2048, 2048), Image.Resampling.LANCZOS)
        image.save(output / (name + '.jpg'), quality=95, subsampling=0, optimize=True)
        print(name, image.size, image.getextrema())
