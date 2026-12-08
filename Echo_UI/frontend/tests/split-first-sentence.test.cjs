const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const test = require('node:test')
const ts = require('typescript')

// The one-line headline of an answer is the first sentence of its written brief.
// Load the real helper from Brief.tsx (no browser, backend or extra dependencies).
const filename = path.join(__dirname, '../src/manager/Brief.tsx')
const source = ts.createSourceFile(filename, fs.readFileSync(filename, 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
const included = new Set(['ABBREVIATION', 'splitFirstSentence'])
const declarations = source.statements.filter((s) =>
  (s.name && included.has(s.name.text)) || (ts.isVariableStatement(s) && s.declarationList.declarations.some((d) => included.has(d.name.text))))
const javascript = ts.transpileModule(declarations.map((s) => s.getText(source).replace(/^export\s+/, '')).join('\n') + '\nmodule.exports = { splitFirstSentence }', {
  compilerOptions: { target: ts.ScriptTarget.ES2022 },
}).outputText
const sandbox = { module: { exports: {} } }
vm.runInNewContext(javascript, sandbox)
const { splitFirstSentence } = sandbox.module.exports

const cases = [
  ['Jonah did 8, vs. the team average of 3.6. That is high.', 'Jonah did 8, vs. the team average of 3.6.', 'That is high.'],
  ['Dr. Smith helped the team. Next is a one-to-one.', 'Dr. Smith helped the team.', 'Next is a one-to-one.'],
  ['Use tools, e.g. Excel. Then review.', 'Use tools, e.g. Excel.', 'Then review.'],
  ['The U.S. Team led it. Later they stopped.', 'The U.S. Team led it.', 'Later they stopped.'],
  ['The average is 3.6 per person. Jonah did 8.', 'The average is 3.6 per person.', 'Jonah did 8.'],
  ['The team did 104 of 174. [DataBuilder:abc] The rest is below.', 'The team did 104 of 174. [DataBuilder:abc]', 'The rest is below.'],
  ['Tables, charts, etc. Next we look at people.', 'Tables, charts, etc.', 'Next we look at people.'],
  ['"Stop." Then he left.', '"Stop."', 'Then he left.'],
  ['See Fig. 3 for details. It shows growth.', 'See Fig. 3 for details.', 'It shows growth.'],
  ['Ask Prof. Lee about it. She knows.', 'Ask Prof. Lee about it.', 'She knows.'],
  ['Meet at 9 p.m. Monday works. Thanks.', 'Meet at 9 p.m. Monday works.', 'Thanks.'],
  ['Is it high? Yes it is.', 'Is it high?', 'Yes it is.'],
  ['It rose. 40 people agreed.', 'It rose.', '40 people agreed.'],
  ['Only one sentence here.', 'Only one sentence here.', ''],
  ['version 2.1 is out. next steps follow.', 'version 2.1 is out. next steps follow.', ''],
  ['', '', ''],
]
for (const [input, first, rest] of cases) {
  test(`first sentence of ${JSON.stringify(input).slice(0, 50)}`, () => {
    assert.deepEqual([...splitFirstSentence(input)], [first, rest])
  })
}
