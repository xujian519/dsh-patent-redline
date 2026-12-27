#!/usr/bin/env node
// Assert a candidate review file modifies only the designated lines and matches the expected edits byte-for-byte.
import { readFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const FIXTURES = join(ROOT, 'tests', 'fixtures', 'review')
const candidatePath = process.argv[2]
if (candidatePath === undefined) {
  console.error('usage: node scripts/check-review-diff.mjs <candidate.md>')
  process.exit(2)
}
const original = await readFile(join(FIXTURES, 'review-draft.md'), 'utf8')
const expected = await readFile(join(FIXTURES, 'review-expected.md'), 'utf8')
const candidate = await readFile(candidatePath, 'utf8')
const origLines = original.split('\n')
const expectedLines = expected.split('\n')
const candidateLines = candidate.split('\n')
const changedIndices = origLines.map((line, i) => line === expectedLines[i] ? -1 : i).filter(i => i >= 0)
const problems = []
if (candidateLines.length !== expectedLines.length) {
  problems.push(`line count ${candidateLines.length} != expected ${expectedLines.length}`)
}
const max = Math.max(origLines.length, expectedLines.length, candidateLines.length)
for (let i = 0; i < max; i += 1) {
  const isChanged = changedIndices.includes(i)
  const want = isChanged ? expectedLines[i] : origLines[i]
  const got = candidateLines[i]
  if (got !== want) {
    problems.push(`line ${i + 1} ${isChanged ? 'changed target' : 'unspecified line'} differs`)
  }
}
const result = {
  ok: problems.length === 0,
  candidate: candidatePath,
  changedLines: changedIndices.map(i => i + 1),
  problems,
}
console.log(JSON.stringify(result, null, 2))
process.exit(result.ok ? 0 : 1)
