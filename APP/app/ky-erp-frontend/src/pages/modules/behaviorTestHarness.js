// Test-only harness: execute actual exported modules and selected component closures.
// React lifecycle and I/O boundaries are injected; no production, browser or provider calls.
import assert from "node:assert/strict";
import vm from "node:vm";
import ts from "typescript";
export const plain=value=>JSON.parse(JSON.stringify(value));
export const settle=async()=>{for(let i=0;i<12;i++)await Promise.resolve()};
export function evaluateModule(source,imports){
  const out=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
  const exports={};vm.runInNewContext(out,{exports,require:id=>{assert.ok(Object.hasOwn(imports,id),"unexpected import "+id);return imports[id]},Date,URL,encodeURIComponent,console});return exports;
}
function parse(source){return ts.createSourceFile("source.jsx",source,ts.ScriptTarget.Latest,true,ts.ScriptKind.JSX)}
function visit(node,fn){fn(node);ts.forEachChild(node,c=>visit(c,fn))}
export function effectCallbacks(source,predicate){
  const found=[];visit(parse(source),node=>{if(ts.isCallExpression(node)&&node.expression.getText()==="useEffect"&&node.arguments.length&&predicate(node.arguments[0],node.arguments[1]))found.push(node.arguments[0].getText())});return found;
}
export function evaluateFunctions(source,names,bindings,effects=[]){
  const byName=new Map();visit(parse(source),node=>{if(ts.isFunctionDeclaration(node)&&node.name&&names.includes(node.name.text)){assert.ok(!byName.has(node.name.text));byName.set(node.name.text,node.getText())}});
  for(const name of names)assert.ok(byName.has(name),"missing behavior "+name);
  const context=vm.createContext({...bindings,console,Date,URL,encodeURIComponent});
  const body=[...byName.values()].join("\n")+"\n({functions:{"+names.join(",")+"},effects:["+effects.join(",")+"]})";
  const result=vm.runInContext(body,context);return {...result,context};
}
