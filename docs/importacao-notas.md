# Importação de notas de fornecedores

Tela única disponível em `/dashboard/notas-fiscais/importar` e `/dashboard/catalogo/importar`. As duas rotas usam o mesmo componente e aceitam XLSX, XML, PDF e fotos no mesmo campo. O formato é identificado antes da leitura. Não é necessário trocar de tela ou selecionar o arquivo novamente.

1. Enviar XML autorizado de NF-e modelo 55, PDF do DANFE ou fotos de todas as páginas.
2. Escolher o estoque e a categoria. Em Configurações → Categorias, a opção “Produto simples por padrão” sugere um SKU por produto no cadastro manual e na importação. A conferência permite ajustar o tipo em cada linha, inclusive em notas mistas. Para roupas com grade, distribuir as quantidades por cor e tamanho. Para produtos simples, conferir a unidade de venda e quantas unidades vêm em cada embalagem. A categoria e o multiplicador de preço podem ser preenchidos em lote.
3. Salvar a conferência para continuar depois ou confirmar a entrada. Ler o documento e salvar a conferência não movimentam estoque.

Para um produto simples, a quantidade de estoque é a quantidade recebida multiplicada pelas unidades de venda por embalagem. Duas caixas de chá vendidas fechadas geram duas unidades. Um display XPLOD com 24 flaconetes vendidos avulsos gera 24 unidades, com o custo do display dividido por 24. Ao confirmar a entrada, o sistema guarda o vínculo entre fornecedor, código, descrição da apresentação, unidade de compra e SKU. Na próxima nota com a mesma apresentação, o SKU e a conversão aparecem bloqueados para edição. Se o fornecedor mudar a embalagem do mesmo código, selecione o SKU já vinculado, confira o novo fator e confirme a apresentação.

Na planilha de grade, uma linha que coincida com o código ou SKU de um produto simples aparece como erro na prévia. Para recebê-lo, use a entrada por documento. O servidor também confere esse vínculo ao processar cada nota. Em caso de conflito, nenhuma linha daquela nota é lançada.

A distribuição da grade deve somar a quantidade recebida. Quantidades fracionadas de compra requerem outro processo. PDFs e fotos precisam conter chave, itens e totais legíveis e consistentes. O XML é preferível para leitura estruturada.

**EAN de fábrica dos produtos simples.** A conferência aproveita o EAN comercial de 8 ou 13 dígitos do XML quando a embalagem recebida é a unidade de venda. Ao abrir um display para venda avulsa, leia o código impresso na unidade. Nas entradas seguintes, a apresentação reconhecida recupera o SKU e seu EAN. No cadastro manual, digite ou leia o EAN antes de salvar. A etiqueta usa esse código, inclusive seus zeros iniciais. O cadastro com grade mantém a geração de códigos internos.

## Leitores de PDF e imagem

No computador de desenvolvimento, na pasta do projeto, executar uma vez:

```powershell
npm run invoices:setup
```

O comando instala versões fixas de PDF.js, Tesseract.js e português, atualiza `package.json` e `package-lock.json` e prepara arquivos em `public/vendor/invoice`. Depois da instalação, incluir os dois arquivos de dependências na revisão e publicação. Em instalações limpas, `npm ci` instala os leitores e `npm run build` prepara os arquivos públicos novamente. Os arquivos gerados não entram no Git.

As dependências dos leitores fazem parte de `package.json` e `package-lock.json`. O build falha se não conseguir preparar seus arquivos, evitando publicar uma instalação sem PDF/OCR.

A leitura ocorre no navegador, com bibliotecas e modelo de OCR servidos pelo próprio site. A API recebe somente os dados extraídos e conferidos. O arquivo original não é armazenado. O computador da cliente não precisa instalar Node nem um serviço para importar notas.

## Gravação e duplicidade

- Exige permissão `imports:write`; rascunhos pertencem ao usuário que os enviou.
- Criação da nota, cadastros, itens, estoque, auditoria e conclusão ocorrem na mesma transação.
- Reenvio da confirmação do mesmo rascunho retorna o resultado anterior. A chave de acesso impede outra entrada com a mesma NF-e, inclusive em outro formato.
- Números com zeros à esquerda também são comparados com entradas antigas por fornecedor. A importação XLSX compartilha a trava de entrada e essa proteção.
- Novos custos recebem o rateio do total da nota, incluindo frete e desconto. Produtos existentes mantêm seus custos e preços cadastrados; o custo desta entrada fica nos itens da nota.
- Não cria contas a pagar. Nenhuma alteração de schema/migração é necessária.

## Verificação

```powershell
npm test -- tests/invoice-document.test.ts
npm run test:integration -- tests/integration/invoice-receipt.test.ts tests/integration/operations.test.ts
```

Os testes de integração usam PostgreSQL descartável em loopback e substituem ambas as URLs do banco. Não apontar testes para produção. Para validar a interface, usar uma base separada e notas sintéticas; a nota inicial da cliente já pode ter estoque cadastrado.

Em 16/11/2026, o PDF original e imagens PNG de suas duas páginas foram lidos no Chrome com as regras de conteúdo da produção: 22 itens, 130 peças, R$ 4.390,50 em produtos, R$ 355,76 de frete e R$ 4.746,26 no total. Também foi validado um XML sintético. Uma imagem renderizada do PDF não substitui testes de fotos de câmera com inclinação ou iluminação ruim.

O OCR pode confundir letras e números nos códigos e descrições. A conferência permite corrigi-los explicitamente, mantendo a leitura original no histórico. Códigos repetidos com descrições diferentes bloqueiam a criação de novos produtos até serem conferidos. A leitura não adivinha dígitos; totais e quantidades precisam fechar antes de salvar o rascunho inicial.

## Planilhas XLSX na tela unificada

O botão “Baixar modelo XLSX” fornece os cabeçalhos reconhecidos. A leitura usa a primeira aba e apresenta produtos, SKU, cor, tamanho, categoria, quantidade, custo e preço de venda. A API de prévia exige imports:write e não grava no banco. Erros por linha impedem confirmar; corrija o XLSX e escolha o arquivo novamente. Não há mapeamento automático de cabeçalhos arbitrários.

A confirmação explícita envia o mesmo arquivo para o importador existente. A entrada mantém o estoque da loja ativa, coleção e linha DEFAULT, atualiza preços conforme a planilha e preserva o processamento por nota e histórico retomável. PDF, XML e fotos usam a conferência por produto simples ou por grade. O botão “Escolher outro arquivo” confirma o descarte das edições ainda não salvas.

Validação dos novos fluxos: `npm test -- tests/import-files.test.ts tests/spreadsheet-preview-api.test.ts`.

Limites da tela: XLSX até 4 MB (envio para API); XML/PDF/fotos até 10 MB por arquivo, até 10 fotos e 25 MB no total. Para lotes maiores, divida a planilha mantendo cada nota no mesmo lote.
