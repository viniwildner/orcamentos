# Modelos de prévia por nicho

Um modelo por nicho em `modelos/<nicho>/`; o motor de rolagem e a fonte ficam em `modelos/comum/`.
Por empresa mudam só os dados do JSON: textos, logo, cores e fotos. O gerador ajusta as cores que não derem contraste.

    python3 gerar.py modelos/esquadrias/exemplo.json saida/
    python3 fotos.py fotos.txt saida/            # baixa e reduz fotos e logos

`obras` é opcional: sem fotos reais da empresa, deixe a lista vazia e a seção some.

Dados reais de empresas e fotos de banco não entram neste repositório, que é público.

## Leva nova

1. Se o nicho já tem modelo, basta um item por empresa no JSON, mais as linhas de logo e fotos.
2. Se não tem, crie `modelos/<nicho>/` com `pagina.html`, `estilo.css`, `img/` e `exemplo.json`.
   - A história vem do trabalho do nicho, não da janela das esquadrias: uma abertura marcante, como o serviço funciona por dentro, o processo, os serviços, as obras (se houver), sobre, dúvidas e contato.
   - `modelos/comum/cena.js` entrega `--p` (0 a 1) em cada `[data-cena]` e marca o passo da vez com `.ativo`. O movimento é CSS.
   - `gerar.py` preenche os `{{campos}}`; os textos padrão `frase` e `final_titulo` são de esquadrias, então informe os do nicho no JSON.
3. Imagens: banco primeiro. No máximo 5 geradas por IA por nicho, só se precisar, e nenhum vídeo de IA.
4. Teste em 1440x900, 1366x650, 820x1180, 390x844 e 360x640, e com movimento reduzido. Sem rolagem lateral.
5. Só use dados verdadeiros da empresa. Mantenha o aviso de conceito, o `noindex` e a nota das imagens.
