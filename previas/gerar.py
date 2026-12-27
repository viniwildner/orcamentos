#!/usr/bin/env python3
"""Gera prévias a partir de um modelo de nicho e de um JSON de empresas.

uso: python3 gerar.py dados.json saida/ [--dominio https://...]

O JSON tem {"modelo": "esquadrias", "empresas": [...]}. Cada empresa vira
saida/modelos/<modelo>/<slug>/index.html e os arquivos do modelo ficam em
saida/modelos/<modelo>/_/. Com "na_raiz": true as páginas saem em saida/<slug>/,
que é o endereço usado nas levas. Veja modelos/esquadrias/exemplo.json.
"""
import argparse
import html
import json
import re
import shutil
import sys
from pathlib import Path
from urllib.parse import quote

AQUI = Path(__file__).resolve().parent
OBRIGATORIOS = ("slug nome marca cidade end desc h1 lead prova servicos sobre_titulo "
                "sobre fatos faq contato_intro assuntos logo cores").split()


def luz(cor):
    canais = [int(cor[i:i + 2], 16) / 255 for i in (1, 3, 5)]
    r, g, b = (c / 12.92 if c <= .03928 else ((c + .055) / 1.055) ** 2.4 for c in canais)
    return .2126 * r + .7152 * g + .0722 * b


def contraste(a, b):
    x, y = sorted((luz(a), luz(b)), reverse=True)
    return (x + .05) / (y + .05)


def ajustar(cor, contra, minimo, fator):
    """Escurece (fator < 1) ou clareia (fator > 1) até atingir o contraste."""
    for _ in range(60):
        if contraste(cor, contra) >= minimo:
            return cor
        c = [int(cor[i:i + 2], 16) for i in (1, 3, 5)]
        c = [v * fator if fator < 1 else v + (255 - v) * (fator - 1) for v in c]
        cor = "#" + "".join(f"{min(255, round(v)):02x}" for v in c)
    raise ValueError(f"não consegui contraste {minimo} para {cor}")


def e(texto):
    return html.escape(str(texto), quote=True)


def telefone(n):
    n = re.sub(r"\D", "", n)[2:]
    return f"({n[:2]}) {n[2:-4]}-{n[-4:]}"


def pagina(emp, modelo, molde, dominio, versao):
    falta = [c for c in OBRIGATORIOS if not emp.get(c)]
    if falta:
        raise ValueError(f"{emp.get('slug', '?')}: faltam {', '.join(falta)}")
    if not emp.get("wa") and not emp.get("email"):
        raise ValueError(f"{emp['slug']}: informe wa ou email")
    base = f"/modelos/{modelo}/_/"
    cores = emp["cores"]
    fundo = ajustar(cores["fundo"], "#ffffff", 9, .92)
    marca = ajustar(cores["marca"], "#ffffff", 4.6, .95)
    wa_txt = "Olá! Vi o site e quero pedir um orçamento."
    if emp.get("wa"):
        wa_link = f"https://wa.me/{emp['wa']}?text={quote(wa_txt)}"
        canais = [f'<li>WhatsApp: <a href="{e(wa_link)}" target="_blank" rel="noopener">{telefone(emp["wa"])}</a></li>']
    else:
        wa_link = f"mailto:{emp['email']}?subject={quote('Pedido de orçamento')}"
        canais = []
    if emp.get("tel"):
        canais.append(f'<li>Telefone: <a href="tel:+{e(emp["tel"])}">{telefone(emp["tel"])}</a></li>')
    if emp.get("email"):
        canais.append(f'<li>E-mail: <a href="mailto:{e(emp["email"])}">{e(emp["email"])}</a></li>')
    canais.append(f'<li>{e(emp["end"])}, {e(emp["cidade"])}</li>')

    lista = "".join(
        f'<li class="passo{" ativo" if i == 0 else ""}"><button type="button" data-ir="{i}">{e(s["nome"])}</button>'
        f'<div><p>{e(s["texto"])}</p></div></li>' for i, s in enumerate(emp["servicos"]))
    fotos = "".join(
        f'<img class="{"ativo" if i == 0 else ""}" src="{e(s["foto"])}" alt="" loading="lazy">'
        for i, s in enumerate(emp["servicos"]))

    obras = ""
    if emp.get("obras"):
        imgs = "".join(f'<img src="{e(o["foto"])}" alt="{e(o["alt"])}" width="1067" height="800" loading="lazy">'
                       for o in emp["obras"])
        obras = (f'<section class="cena obras" data-cena><div class="palco"><div class="trilho" tabindex="0" role="group" aria-label="Fotos de obras">'
                 f'<header><h2>Obras da {e(emp["marca"])}</h2><p>{e(emp.get("obras_texto", ""))}</p></header>{imgs}'
                 f'</div></div></section>')

    campos = {k: e(emp[k]) for k in ("nome", "marca", "cidade", "end", "desc", "h1", "lead", "prova",
                                     "sobre_titulo", "contato_intro", "logo")}
    campos.update(
        wa=e(emp.get("wa") or ""), email=e(emp.get("email") or ""),
        canal="WhatsApp" if emp.get("wa") else "e-mail",
        chamar="Chamar no WhatsApp" if emp.get("wa") else "Pedir por e-mail",
        base=base, base_abs=dominio + base, versao=versao, wa_link=e(wa_link),
        cor_marca=marca, cor_sobre_marca="#ffffff", cor_fundo=fundo,
        cor_realce=ajustar(cores["realce"], fundo, 4.5, 1.05),
        logo_fundo=emp.get("logo_fundo", "claro"),
        frase=e(emp.get("frase", "A melhor parte da casa pode estar lá fora.")),
        final_titulo=e(emp.get("final_titulo", "Conte como é o vão. A janela sai sob medida.")).replace(". ", ".<br>"),
        n_servicos=len(emp["servicos"]), servicos_lista=lista.replace("<ul>", ""), servicos_fotos=fotos, obras=obras,
        sobre="".join(f"<p>{e(p)}</p>" for p in emp["sobre"]),
        fatos="".join(f"<div><dt>{e(a)}</dt><dd>{e(b)}</dd></div>" for a, b in emp["fatos"]),
        faq="".join(f"<details><summary>{e(q)}</summary><p>{e(r)}</p></details>" for q, r in emp["faq"]),
        canais="".join(canais),
        assuntos="".join(f"<option>{e(a)}</option>" for a in emp["assuntos"]),
        nota_imagens="As fotos de obras são da própria empresa; as demais imagens são ilustrativas." if obras
        else "As imagens são ilustrativas.")
    saida = re.sub(r"\{\{(\w+)\}\}", lambda m: str(campos[m[1]]), molde)
    return saida.replace("<ul><li class=\"passo", "<ul data-grupo><li class=\"passo").replace(
        '<div class="fotos">', '<div class="fotos" data-grupo>')


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("dados", type=Path)
    ap.add_argument("saida", type=Path)
    ap.add_argument("--dominio", default="https://wildner-previas.vercel.app")
    a = ap.parse_args()
    dados = json.loads(a.dados.read_text("utf-8"))
    modelo = dados["modelo"]
    origem = AQUI / "modelos" / modelo
    molde = (origem / "pagina.html").read_text("utf-8")
    raiz = a.saida / "modelos" / modelo
    comum = raiz / "_"
    comum.mkdir(parents=True, exist_ok=True)
    shutil.copytree(origem / "img", comum / "img", dirs_exist_ok=True)
    shutil.copytree(AQUI / "modelos/comum/fontes", comum / "fontes", dirs_exist_ok=True)
    shutil.copy(AQUI / "modelos/comum/cena.js", comum)
    shutil.copy(origem / "estilo.css", comum)
    versao = f"{hash_simples((origem / 'estilo.css').read_bytes() + (AQUI / 'modelos/comum/cena.js').read_bytes())}"
    for emp in dados["empresas"]:
        destino = (a.saida if dados.get("na_raiz") else raiz) / emp["slug"]
        if dados.get("na_raiz") and destino.exists():
            raise SystemExit(f"/{emp['slug']}/ já existe; use outro slug para não trocar uma prévia enviada")
        destino.mkdir(parents=True, exist_ok=True)
        (destino / "index.html").write_text(pagina(emp, modelo, molde, a.dominio, versao), "utf-8")
        print("gerada", destino)


def hash_simples(b):
    import hashlib
    return hashlib.sha1(b).hexdigest()[:8]


if __name__ == "__main__":
    sys.exit(main())
