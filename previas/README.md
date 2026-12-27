# Modelos de prévia por nicho

Um modelo por nicho em `modelos/<nicho>/`; o motor de rolagem e a fonte ficam em `modelos/comum/`.
Por empresa mudam só os dados do JSON: textos, logo, cores e fotos. O gerador ajusta as cores que não derem contraste.

    python3 gerar.py modelos/esquadrias/exemplo.json saida/
    python3 fotos.py fotos.txt saida/            # baixa e reduz fotos e logos

`obras` é opcional: sem fotos reais da empresa, deixe a lista vazia e a seção some.

Dados reais de empresas e fotos de banco não entram neste repositório, que é público.
