# Invented cards and order slips for the normal-day run (no real people or numbers), plus the
# synthetic voice notes (macOS voices). Usage: python3 -I make-media.py <out folder>
import os, subprocess, sys
from PIL import Image, ImageDraw, ImageFilter, ImageFont

out = sys.argv[1]
os.makedirs(out, exist_ok=True)
F = '/System/Library/Fonts/Supplemental/Arial.ttf'
FB = '/System/Library/Fonts/Supplemental/Arial Bold.ttf'

def card(name, dob, city, number, file, blur=0, rotate=0, scale=1.0):
    im = Image.new('RGB', (900, 560), (236, 242, 250))
    d = ImageDraw.Draw(im)
    d.rectangle([0, 0, 900, 110], fill=(30, 70, 140))
    d.text((40, 30), 'EXAMPLE TRADERS CLUB - MEMBER CARD', font=ImageFont.truetype(FB, 40), fill='white')
    f = ImageFont.truetype(F, 38)
    for i, (k, v) in enumerate([('Name', name), ('DOB', dob), ('City', city), ('Member No.', number)]):
        d.text((60, 150 + i * 90), f'{k}:', font=f, fill=(60, 60, 60))
        d.text((330, 150 + i * 90), v, font=ImageFont.truetype(FB, 40), fill=(10, 10, 10))
    if scale != 1.0: im = im.resize((int(900 * scale), int(560 * scale)))
    if blur: im = im.filter(ImageFilter.GaussianBlur(blur))
    if rotate: im = im.rotate(rotate, expand=True, fillcolor=(120, 110, 100))
    im.save(os.path.join(out, file), quality=80)

def slip(lines, file, rotate=0):
    im = Image.new('RGB', (700, 120 + 70 * len(lines)), (252, 250, 240))
    d = ImageDraw.Draw(im)
    d.text((30, 25), 'ORDER SLIP', font=ImageFont.truetype(FB, 40), fill=(20, 20, 20))
    for i, l in enumerate(lines):
        d.text((30, 100 + i * 70), l, font=ImageFont.truetype(F, 36), fill=(30, 30, 90))
    if rotate: im = im.rotate(rotate, expand=True, fillcolor=(90, 90, 90))
    im.save(os.path.join(out, file), quality=80)

card('Meera Testwala', '14/03/1991', 'Exampur', '7305 1846 2290', 'card-meera.jpg')
card('Kabir Sampleton', '02/11/1985', 'Demonagar', '4417 2093 8861', 'card-kabir-blur.jpg', blur=4.5, scale=0.45)
card('Nisha Placeholder', '21/07/1994', 'Testpur', '5520 7718 3046', 'card-nisha-turned.jpg', rotate=90)
card('Arjun Fakeman', '09/09/1979', 'Exampur', '6631 0457 9912', 'card-arjun.jpg')
card('Leela Inventa', '30/01/2000', 'Demonagar', '0042 1111 2222', 'card-leela.jpg')
slip(['Customer: Ravi Example', 'Item: Basmati rice, 12 boxes', 'Amount: Rs 4,250', 'Date: 28/12/2026'], 'slip-ravi.jpg', rotate=-8)

voices = {
    'v-hi-sunita': ('Lekha', 'सुनीता एग्ज़ाम्पल का ऑर्डर डाल दो, पाँच बॉक्स चीनी, ग्यारह सौ रुपये।'),
    'v-hi-total': ('Lekha', 'आज कुल कितने ऑर्डर आए, और टोटल कितना हुआ?'),
    'v-en-stock': ('Rishi', 'Please add twenty boxes to the stock sheet.'),
    'v-en-farah': ('Rishi', 'Add an order for Farah Example, two boxes of flour, five hundred rupees, in the orders sheet.'),
    'v-pa-hisab': ('Lekha', 'अज्ज दा हिसाब दस्सो, किन्ने ऑर्डर आए?'),
    'v-mix-rule': ('Lekha', 'एक बात याद रखना, delivery हमेशा शाम छह बजे के बाद होती है।'),
    'v-hi-alice': ('Lekha', 'ऐलिस एग्ज़ाम्पल को मैसेज भेजो कि उनका ऑर्डर कल सुबह आएगा।'),
}
for name, (voice, text) in voices.items():
    aiff = os.path.join(out, name + '.aiff')
    subprocess.run(['say', '-v', voice, '-o', aiff, text], check=True)
    subprocess.run(['ffmpeg', '-loglevel', 'error', '-y', '-i', aiff, '-ar', '16000', '-ac', '1', '-c:a', 'libopus', '-b:a', '16k', os.path.join(out, name + '.ogg')], check=True)
    os.remove(aiff)
print('made', sorted(os.listdir(out)))
