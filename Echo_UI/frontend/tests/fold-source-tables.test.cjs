const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const test = require('node:test')
const ts = require('typescript')

// Multi-row "Source rows" tables fold away behind "Show the data"; one-row figures stay in the answer.
// Load the real helper from Brief.tsx (no browser, backend or extra dependencies).
const filename = path.join(__dirname, '../src/manager/Brief.tsx')
const source = ts.createSourceFile(filename, fs.readFileSync(filename, 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
const fn = source.statements.find((s) => s.name && s.name.text === 'foldSourceTables')
const javascript = ts.transpileModule(fn.getText(source).replace(/^export\s+/, '') + '\nmodule.exports = { foldSourceTables }', {
  compilerOptions: { target: ts.ScriptTarget.ES2022 },
}).outputText
const sandbox = { module: { exports: {} } }
vm.runInNewContext(javascript, sandbox)
const { foldSourceTables } = sandbox.module.exports
const j = (v) => JSON.stringify(v)

const label = { kind: 'text', text: 'Source rows (exploratory SQL; metric grain and meaning require independent review) [SQL1]' }
const many = { kind: 'table', text: '| X | V |\n| --- | --- |\n| a | 1 |\n| b | 2 |' }
const one = { kind: 'table', text: '| X | V |\n| --- | --- |\n| a | 1 |' }
const prose = { kind: 'text', text: 'Jonah is above the team average.' }

test('a labelled multi-row table is folded away and the prose stays', () => {
  const out = foldSourceTables([label, many, { kind: 'heading', text: 'Provisional interpretation' }, prose])
  assert.equal(j(out.blocks), j([{ kind: 'heading', text: 'Provisional interpretation' }, prose]))
  assert.equal(j(out.tables), j([many.text]))
})

test('a one-row table (the figure itself) stays in the answer', () => {
  const blocks = [{ kind: 'heading', text: 'Source rows (catalog metric)' }, one, prose]
  const out = foldSourceTables(blocks)
  assert.equal(j(out.blocks), j(blocks))
  assert.equal(out.tables.length, 0)
})

test('an answer with no table is unchanged', () => {
  const out = foldSourceTables([prose])
  assert.equal(j(out.blocks), j([prose]))
  assert.equal(out.tables.length, 0)
})

test('a table without a source-rows label stays', () => {
  const blocks = [{ kind: 'text', text: 'Summary' }, many]
  assert.equal(j(foldSourceTables(blocks).blocks), j(blocks))
})
