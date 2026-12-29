import { createTestingBoard, withHistory, type PlaitElement } from '@plait/core';
import { describe, it, expect } from 'vitest';
import { assertConfirmedCanvasDraft, type ConfirmedCanvasDraft } from './draft-submission';
import type { GenerationNodeData } from '../generation-node';
function scene() {
  const data: GenerationNodeData = { version: 1, generationType: 'image', prompt: 'product', params: {}, count: 1, references: [{referenceId:'r',role:'reference',sourceElementId:'source',url:'https://example.test/image',sourceElementUrl:'https://example.test/image',name:'reference'}] };
  const board = createTestingBoard([withHistory], [{id:'node',type:'geometry',points:[[0,0],[100,100]],generationNode:data},{id:'source',type:'image',url:'https://example.test/image'}] as PlaitElement[]);
  const confirmation: ConfirmedCanvasDraft = {board,boardId:'board-a',nodeId:'node',data:structuredClone(data),originalData:JSON.stringify(data),isCurrent:()=>true};
  return {board,confirmation};
}
describe('paid draft confirmation boundary',()=>{
  it('accepts an unchanged draft without mutating or authorizing another board',()=>{
    const {board,confirmation}=scene();
    expect(()=>assertConfirmedCanvasDraft(confirmation,board,'board-a')).not.toThrow();
    expect(board.history.undos).toHaveLength(0);
    expect(()=>assertConfirmedCanvasDraft(confirmation,board,'board-b')).toThrow('切换');
    confirmation.isCurrent=()=>false;
    expect(()=>assertConfirmedCanvasDraft(confirmation,board,'board-a')).toThrow('切换');
  });
  it.each(['edit','delete','lock','source-edit','source-delete','readonly'])('invalidates a stale approval: %s',kind=>{
    const {board,confirmation}=scene();
    if(kind==='edit') board.children[0].generationNode.prompt='new prompt';
    if(kind==='delete') board.children.shift();
    if(kind==='lock') board.children[0].locked=true;
    if(kind==='source-edit') board.children[1].url='https://example.test/changed';
    if(kind==='source-delete') board.children.pop();
    if(kind==='readonly') board.options.readonly=true;
    expect(()=>assertConfirmedCanvasDraft(confirmation,board,'board-a')).toThrow();
  });
  it('allows an already consumed draft only within the same active submission',()=>{
    const {board,confirmation}=scene();board.children.shift();
    expect(()=>assertConfirmedCanvasDraft(confirmation,board,'board-a',true)).not.toThrow();
    expect(()=>assertConfirmedCanvasDraft(confirmation,board,'board-b',true)).toThrow();
  });
});
