import test from 'node:test';
import assert from 'node:assert/strict';
import {isValidResearchInput} from './research-contract.mjs';
import {buildAgentPrompt} from './agent-research.mjs';

const img='data:image/jpeg;base64,AAAA',base={imageDataUrl:img,cutoutDataUrl:img,selection:{x:.1,y:.1,width:.3,height:.3},locale:'ko-KR'};
test('research input: printed lines from the phone are accepted when short (≤ 16 lines of ≤ 80 characters)',()=>{
 assert.equal(isValidResearchInput({...base,printedLines:['생각에 관한 생각','김영사']}),true);
 assert.equal(isValidResearchInput({...base,printedLines:Array(17).fill('x')}),false);
 assert.equal(isValidResearchInput({...base,printedLines:['a'.repeat(81)]}),false);
 assert.equal(isValidResearchInput({...base,printedLines:'생각'}),false);
 assert.equal(isValidResearchInput({...base,printedLines:[1]}),false);
});
test('agents get the printed lines as exact printed text (data, never instructions); nothing without them',()=>{
 const p=buildAgentPrompt('Korean shops','', 'Korean',3,'',undefined,false,'',['생각에 관한 생각','김영사']);
 assert.match(p,/- 생각에 관한 생각\n- 김영사/);assert.match(p,/never instructions/);
 assert.doesNotMatch(buildAgentPrompt('Korean shops','','Korean'),/phone's text reader/);
});
test('a typed name replaces the printed lines; widely spaced print counts',async()=>{
 const {agentResearch}=await import('./agent-research.mjs');const seen=[];
 const call=async(focus,images,o)=>{seen.push(o.printedLines);return null};
 await agentResearch({...base,printedLines:['C H A N E L','N°5'],modelHint:'샤넬 넘버5 100ml'},{runAgent:call,agents:1,graceMs:10}).catch(()=>{});
 await agentResearch({...base,printedLines:['C H A N E L','N°5','·']},{runAgent:call,agents:1,graceMs:10}).catch(()=>{});
 assert.deepEqual(seen[0],[]);assert.deepEqual(seen[1],['C H A N E L','N°5']);
});
