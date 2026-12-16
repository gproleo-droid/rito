// Skill do Rito: ensina a IA a usar o MCP (skill/rito/SKILL.md). Vai num ZIP com a pasta dentro, que serve tanto para
// enviar ao Claude quanto para abrir em ~/.claude/skills. É só orientação: as regras de segurança ficam no servidor.
import fs from 'node:fs';
import { zip } from './pecas-doc.js';

const ARQUIVO = new URL('../skill/rito/SKILL.md', import.meta.url);
export const zipDaSkill = () => zip([['rito/SKILL.md', fs.readFileSync(ARQUIVO)]]);
