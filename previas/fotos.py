#!/usr/bin/env python3
"""Baixa e prepara as fotos e logos das prévias.

uso: python3 fotos.py fotos.txt saida/ [producao]

Cada linha de fotos.txt: "<caminho de saída> <largura> <url ou arquivo>".
Se o endereço de produção já tiver o arquivo, ele vem de lá pronto; senão baixa
da origem, reduz para a largura pedida e grava no formato da extensão.
"""
import io
import sys
import urllib.error
import urllib.request
from pathlib import Path

from PIL import Image, ImageCms, ImageOps


def baixar(url):
    pedido = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0"})
    with urllib.request.urlopen(pedido, timeout=60) as r:
        return r.read()


def preparar(dados, largura, destino):
    img = ImageOps.exif_transpose(Image.open(io.BytesIO(dados)))
    icc = img.info.get("icc_profile")
    alfa = "A" in img.getbands() or "transparency" in img.info
    if icc and img.mode == "RGB":
        img = ImageCms.profileToProfile(img, ImageCms.ImageCmsProfile(io.BytesIO(icc)),
                                        ImageCms.createProfile("sRGB"))
    img = img.convert("RGBA" if alfa else "RGB")
    if img.width > largura:
        img = img.resize((largura, round(img.height * largura / img.width)), Image.LANCZOS)
    img.info.pop("icc_profile", None)
    img.save(destino, quality=78, method=5)


def main(lista, saida, producao=""):
    erros = 0
    for linha in Path(lista).read_text("utf-8").splitlines():
        if not linha.strip() or linha.startswith("#"):
            continue
        nome, largura, origem = linha.split(None, 2)
        destino = Path(saida) / nome
        destino.parent.mkdir(parents=True, exist_ok=True)
        if producao:
            try:
                dados = baixar(f"{producao}/{nome}")
                Image.open(io.BytesIO(dados)).verify()
                destino.write_bytes(dados)
                print("da produção", nome)
                continue
            except (urllib.error.URLError, OSError, SyntaxError):
                pass
        try:
            dados = baixar(origem) if origem.startswith("http") else Path(origem).read_bytes()
            preparar(dados, int(largura), destino)
            print("da origem", nome, destino.stat().st_size)
        except Exception as erro:
            print("não baixou", nome, erro, file=sys.stderr)
            erros += 1
    return 1 if erros else 0


if __name__ == "__main__":
    sys.exit(main(*sys.argv[1:]))
