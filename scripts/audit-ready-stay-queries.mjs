// Static query inventory. Reports unknown projections rather than evaluating code.
import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';
const rows=[];
function files(dir){return fs.readdirSync(dir,{withFileTypes:true}).flatMap(e=>e.isDirectory()?files(path.join(dir,e.name)):/\.tsx?$/.test(e.name)&&!e.name.includes('.test.')?[path.join(dir,e.name)]:[]);}
for(const file of files('src')){
 const source=fs.readFileSync(file,'utf8');const ast=ts.createSourceFile(file,source,ts.ScriptTarget.Latest,true);const constants=new Map();
 const scan=n=>{if(ts.isVariableDeclaration(n)&&ts.isIdentifier(n.name)&&n.initializer)constants.set(n.name.text,n.initializer);ts.forEachChild(n,scan);};scan(ast);
 function literal(n,seen=new Set()){
  if(!n)return undefined;
  if(ts.isStringLiteralLike(n))return n.text;
  if(ts.isIdentifier(n)&&constants.has(n.text)&&!seen.has(n.text)){seen.add(n.text);return literal(constants.get(n.text),seen);}
  if(ts.isBinaryExpression(n)&&n.operatorToken.kind===ts.SyntaxKind.PlusToken){const a=literal(n.left,new Set(seen)),b=literal(n.right,new Set(seen));return a!==undefined&&b!==undefined?a+b:undefined;}
  if(ts.isCallExpression(n)&&ts.isPropertyAccessExpression(n.expression)&&n.expression.name.text==='join'&&ts.isArrayLiteralExpression(n.expression.expression)){
   const values=n.expression.expression.elements.map(x=>literal(x,new Set(seen)));if(values.every(x=>x!==undefined))return values.join(literal(n.arguments[0])??',');
  }
 }
 function alternatives(n,seen=new Set()){
  if(n&&ts.isIdentifier(n)&&constants.has(n.text)&&!seen.has(n.text)){seen.add(n.text);return alternatives(constants.get(n.text),seen);}
  if(n&&ts.isConditionalExpression(n))return [...alternatives(n.whenTrue,new Set(seen)),...alternatives(n.whenFalse,new Set(seen))];
  const value=literal(n,seen);return value===undefined?[]:[value];
 }
 function visit(n){
  if(ts.isCallExpression(n)&&ts.isPropertyAccessExpression(n.expression)&&n.expression.name.text==='from'&&literal(n.arguments[0])==='ready_stays'){
   let current=n;const methods=[];let projection;let projections=[];
   while(current.parent&&ts.isPropertyAccessExpression(current.parent)&&current.parent.expression===current&&ts.isCallExpression(current.parent.parent)){
    const call=current.parent.parent;const method=current.parent.name.text;methods.push(method);
    if(method==='select'){projections=call.arguments.length?alternatives(call.arguments[0]):['*'];projection=projections[0];}current=call;
   }
   const text=n.expression.expression.getText(ast);
   rows.push({file,line:ast.getLineAndCharacterOfPosition(n.getStart()).line+1,client:text,methods,projection:projection??(methods.includes('select')?'UNRESOLVED':'NO_SELECT'),projections,privateProjection:projections.some(p=>/reservation_proof_(path|name)|(^|,)\s*\*/.test(p))});
  }
  ts.forEachChild(n,visit);
 }visit(ast);
}
const report={queries:rows.length,unresolved:rows.filter(x=>x.projection==='UNRESOLVED'),wildcards:rows.filter(x=>x.projection==='*'),privateProjections:rows.filter(x=>x.privateProjection),rows};
const output=process.argv[2]??'/private/tmp/ready-proof-release-prep/query-audit.json';fs.writeFileSync(output,JSON.stringify(report,null,2));
console.log(JSON.stringify({queries:report.queries,unresolved:report.unresolved.length,wildcards:report.wildcards.length,privateProjections:report.privateProjections.map(x=>({file:x.file,line:x.line}))},null,2));
if(report.unresolved.length||report.wildcards.length)process.exitCode=1;
