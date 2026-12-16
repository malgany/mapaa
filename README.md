# MAPAA

Mapa de fotos aéreas de Campo Grande (GeoCG da prefeitura) que segue o GPS do celular.

- Barra à direita: Rua, Trecho e Bairro (toque ou arraste o dedo).
- Bússola no alto: alterna entre norte fixo e mapa virado para onde você está indo.
- Se arrastar o mapa, aparece um botão embaixo para voltar a seguir você.
- `?demo` no fim do link simula um carro andando no bairro Maria Aparecida Pedrossian.

## Rodar e testar

É um site estático, sem build. O GPS só funciona em HTTPS (ou em `localhost`).

- No PC: `npx serve .` (ou `python -m http.server`) e abra `http://localhost:3000/?demo`.
- No celular: publique a pasta em qualquer hospedagem estática com HTTPS (GitHub Pages, Netlify, Cloudflare Pages)
  e, no Chrome do Android, use "Adicionar à tela inicial" / "Instalar app".

As fotos vêm de https://geocg.campogrande.ms.gov.br (camada `sefaz:ortofotos`), carregadas ao vivo.

## Calibração (temporária)

Abra com `?calibrar`. Passo 1: parado num ponto conhecido, arraste o mapa até a seta ficar onde você está.
Passo 2: arraste o tracejado dos lotes até bater com a foto. "Aplicar" salva no aparelho; "Copiar" gera o texto com os números.
