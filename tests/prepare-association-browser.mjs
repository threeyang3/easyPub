// Prepare the same real workbench fixture without launching any browser.
// Serve output and exercise it with the in-app browser.
import { buildWorkbenchFixture } from "./fixtures/workbench-bundle.mjs";
import {readFile,mkdir,writeFile} from 'node:fs/promises';
import path from 'node:path';
const output=process.argv[2];if(!output)throw new Error('Pass an output directory');
const bundle = await buildWorkbenchFixture();
await mkdir(output,{recursive:true});
await writeFile(path.join(output,'workbench.js'),bundle.outputFiles[0].text);
await writeFile(path.join(output,'styles.css'),await readFile('styles.css'));
await writeFile(path.join(output,'index.html'),`<!doctype html><html lang="zh-CN"><meta charset="utf-8"><link rel="stylesheet" href="styles.css"><style>:root{--background-primary:#fff;--background-secondary:#f4f4f4;--text-normal:#333;--text-muted:#666;--background-modifier-border:#ddd}body{margin:0;font:14px system-ui}#workbench{height:100vh;max-width:1100px;margin:auto}button,input,select{font:inherit;padding:8px;margin:4px}</style><nav><button id="fail">模拟 Hexo 同步失败</button><button id="recover">恢复 Hexo 同步</button><button id="inspect">查看测试存储</button><pre id="store"></pre></nav><aside id="workbench"></aside><script type="module" src="workbench.js"></script><script>document.querySelector('#fail').onclick=()=>window.fixture.associationFailure(true);document.querySelector('#recover').onclick=()=>window.fixture.associationFailure(false);document.querySelector('#inspect').onclick=()=>document.querySelector('#store').textContent=window.fixture.read()+'\\nHEXO: '+[...window.fixture.associationFiles.values()].join('\\n');</script></html>`);
console.log(output);
