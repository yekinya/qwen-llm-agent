import {diagnose} from '../../openclaude/src/local/incidentEvidence.mjs'
import {realpathSync} from 'node:fs'
console.log(await diagnose(realpathSync(process.cwd()),process.argv.slice(2)))
