const express = require('express')
const cors = require('cors')
const fs = require('fs')
const path = require('path')
const { buildSaleReceipt } = require('./receipt-builder')
const { buildProductLabels, buildLabelStrip } = require('./label-builder')
const winPrint = require('./win-print')
const { OnlineQueue } = require('./online-queue')

const printRaw = (printer, buffer) => winPrint.printRaw(printer, buffer)

// config.json (criado pelo install.bat) ou variáveis de ambiente, que têm prioridade.
function loadConfig() {
  const configPath = process.env.DONNATICY_PRINT_CONFIG || path.join(__dirname, 'config.json')
  let file = {}
  if (fs.existsSync(configPath)) {
    // O PowerShell 5.1 grava UTF-8 com BOM, que o JSON.parse rejeita.
    file = JSON.parse(fs.readFileSync(configPath, 'utf8').replace(/^\uFEFF/, ''))
  }
  const origins = process.env.ALLOWED_ORIGINS
    ? process.env.ALLOWED_ORIGINS.split(',')
    : [].concat(file.allowedOrigins || [])
  const allowedOrigins = origins.map((o) => String(o).trim().replace(/\/+$/, '')).filter(Boolean)
  return {
    installationId: file.installationId || null,
    printerName: process.env.PRINTER_NAME || file.printerName || 'MP-4200 TH',
    allowedOrigins: allowedOrigins.length > 0 ? allowedOrigins : ['https://example.invalid'],
  }
}

const config = loadConfig()
const PRINTER_NAME = config.printerName
const ALLOWED_ORIGINS = config.allowedOrigins

// Arquivo próprio, ao lado do config.json: o instalador regrava só a configuração dele.
const onlineQueue = new OnlineQueue({
  file: path.join(path.dirname(process.env.DONNATICY_PRINT_CONFIG || path.join(__dirname, 'config.json')), 'online.json'),
  print: (buffer) => printRaw(PRINTER_NAME, buffer),
})

const app = express()

// Chrome pede autorização explícita (Private Network Access) para um site acessar o loopback.
app.use((req, res, next) => {
  if (req.headers['access-control-request-private-network'] === 'true') {
    res.setHeader('Access-Control-Allow-Private-Network', 'true')
  }
  next()
})
app.use(cors({ origin: ALLOWED_ORIGINS }))
// O cors() só omite cabeçalhos; aqui a requisição de outra origem é de fato recusada.
app.use((req, res, next) => {
  const origin = req.headers.origin
  if (origin && !ALLOWED_ORIGINS.includes(origin)) {
    return res.status(403).json({ error: 'Origem não autorizada a imprimir' })
  }
  next()
})
app.use(express.json())

app.get('/status', (_req, res) => {
  res.json({ status: 'online', printer: PRINTER_NAME, service: 'donnaticy-print',
    version: require('./package.json').version, installationId: config.installationId, onlineOrders: onlineQueue.status() })
})

// O endereço vem do cabeçalho Origin, já conferido acima: uma página não aponta a impressora para outro site.
app.post('/connect', (req, res) => {
  const token = req.body && req.body.token
  if (!req.headers.origin || typeof token !== 'string' || !/^[0-9a-f]{64}$/.test(token)) {
    return res.status(400).json({ error: 'Conexão inválida' })
  }
  onlineQueue.connect(req.headers.origin, token)
  res.json({ success: true })
})

app.post('/print', async (req, res) => {
  const { type, data, store } = req.body || {}

  if (!type || !data) {
    return res.status(400).json({ error: 'Campos type e data são obrigatórios' })
  }

  let buffer
  try {
    switch (type) {
      case 'sale_receipt':
      case 'sale_receipt_delivery':
        buffer = buildSaleReceipt(data, store || {})
        break
      case 'product_labels':
        buffer = buildProductLabels(data.labels)
        break
      case 'product_label_strip':
      case 'product_label_strip_factory_ean':
        buffer = await buildLabelStrip(data.labels)
        break
      default:
        return res.status(400).json({ error: `Tipo de impressão inválido: ${type}` })
    }
  } catch (err) {
    return res.status(400).json({ error: `Erro ao gerar impressão: ${err.message}` })
  }

  try {
    await printRaw(PRINTER_NAME, buffer)
    res.json({ success: true })
  } catch (err) {
    res.status(500).json({ error: `Erro ao imprimir: ${err.message}` })
  }
})

const PORT = process.env.PORT || 15555

if (require.main === module) app.listen(PORT, '127.0.0.1', () => {
  onlineQueue.start()
  console.log(`\n  Donna Ticy Print Service`)
  console.log(`  ------------------------`)
  console.log(`  URL:        http://127.0.0.1:${PORT}`)
  console.log(`  Impressora: ${PRINTER_NAME}`)
  console.log(`  Origens:    ${ALLOWED_ORIGINS.join(', ')}`)
  console.log(`  Status:     http://127.0.0.1:${PORT}/status\n`)
})

module.exports = { app, loadConfig, onlineQueue }
