# Screenshots of the local app at iPhone size, side by side. Reads the sign-in token from /tmp/tok (seed_demo.py writes it).
import asyncio, sys
from playwright.async_api import async_playwright
from PIL import Image
# usage: pageshot.py out.png theme path [path...]   (each path, optionally "path|design.png")
out, theme, paths = sys.argv[1], sys.argv[2], sys.argv[3:]
async def m():
    async with async_playwright() as p:
        b = await p.chromium.launch(); files = []
        for item in paths:
            path, _, design = item.partition('|')
            if design: files.append(design)
            c = await b.new_context(viewport={'width': 390, 'height': 844})
            await c.add_init_script("localStorage.setItem('khotta.token', '%s'); localStorage.setItem('khotta.theme','%s')" % (open('/tmp/tok').read(), theme))
            pg = await c.new_page(); errs = []; pg.on('pageerror', lambda e: errs.append(str(e)))
            await pg.goto('http://127.0.0.1:8077' + path); await pg.wait_for_timeout(1300)
            f = '/tmp/shots/pg-%d.png' % len(files); await pg.screenshot(path=f); files.append(f)
            if errs: print(path, errs)
            await c.close()
        W = Image.new('RGB', (400 * len(files), 844), 'white')
        for i, f in enumerate(files): W.paste(Image.open(f).convert('RGB').resize((390, 844)), (i * 400, 0))
        W.save(out); await b.close()
asyncio.run(m())
