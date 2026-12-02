import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import EasyPub from "../main";
import fs from "node:fs/promises";
import { HexoFormatModal } from "../modals/HexoFormatModal";
import { DraftSyncModal } from "../modals/DraftSyncModal";
import { wechatHash } from "../utils/wechatHash";
import { PLATFORMS } from "../types";
import { WechatView, WECHAT_VIEW } from "../views/WechatView";
import { Modal } from "obsidian";
import { TFile } from "obsidian";
import { PublishingView } from "../views/PublishingView";
import { normalizeSettings } from "../utils/settings";
import { writePublishedFile } from "../utils/publishFiles";
import { mkdtemp, writeFile, readFile, readdir, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

export async function runPublishingWorkbenchTests() {
  const dom = new JSDOM('<div id="panel"></div>');
  const prototype = dom.window.HTMLElement.prototype as any;
  prototype.empty = function () { this.replaceChildren(); };
  prototype.addClass = function (name: string) { this.classList.add(name); };
  prototype.appendText = function (text: string) { this.append(text); };
  prototype.createEl = function (tag: string, options: any = {}) {
    const el = dom.window.document.createElement(tag);
    if (options.text) el.textContent = options.text;
    if (options.cls) el.className = options.cls;
    if (options.type) el.setAttribute('type', options.type);
    if (options.value) el.setAttribute('value', options.value);
    this.append(el); return el;
  };
  prototype.createDiv = function (options: any) { return this.createEl('div', options); };
  const files = ['a.md', 'b.md'].map(p => Object.assign(new TFile(), { path:p, extension:'md', basename:p }));
  let active: TFile | null = null, opened = 0;
  const listeners = new Map<string, (file: TFile | null) => void>();
  let pending: ((value: string) => void) | undefined;
  const app: any = {
    vault: { getAbstractFileByPath: (path: string) => files.find(file => file.path === path) ?? null, read: async (file: TFile) => file === files[0] && pending === undefined
      ? new Promise<string>(resolve => { pending = resolve; }) : `---\ntitle: ${file.basename}\n---\nText`,
      on: (event: string, fn: (file: TFile) => void) => { listeners.set(event, fn); },
    },
    workspace: { getActiveFile: () => active, requestSaveLayout: () => {},
      on: (event: string, fn: (file: TFile) => void) => { listeners.set(event, fn); } },
  };
  const plugin: any = { app, settings:normalizeSettings(null), openHexoControlRoom: async () => { opened++; } };
  const view = new PublishingView({} as any, plugin);
  const root = dom.window.document.querySelector('#panel') as any;
  Object.assign(view, { app, contentEl:root, registerEvent:() => {} });
  const flush = () => new Promise(resolve => setImmediate(resolve));
  const button = (label: string) => [...root.querySelectorAll('button')].find((el: any) => el.textContent === label) as HTMLButtonElement;
  try {
    await view.onOpen();
    assert.match(root.textContent, /打开一篇 Markdown/);
    button('Hexo 管理后台').click(); await flush(); assert.equal(opened, 1);
    active = files[0]; listeners.get('file-open')!(active); // Read A remains pending.
    active = files[1]; listeners.get('file-open')!(active); await flush();
    pending!('---\ntitle: stale A\n---\nold'); await flush();
    assert.match(root.textContent, /b.md/); assert.doesNotMatch(root.textContent, /stale A/);
    assert.ok(button('基础排版'), 'Original notes expose the same basic formatting entry');
    let queries = 0, creations = 0;
    plugin.hasRelatedDraft = async () => {queries++; return false;};
    plugin.preparePublish = async (_platform: unknown, _refresh: boolean, options: any) => {
      assert.equal(options.sourceFile, files[1]); creations++;
    };
    assert.equal(queries, 0);
    button('查找并打开').click(); await flush();
    assert.equal(queries, 1); assert.ok(button('创建稿件'));
    button('创建稿件').click(); await flush();
    assert.equal(creations, 1); assert.equal(queries, 1);
    // A move/delete after checking must recover on the same rendered row.
    plugin.hasRelatedDraft = async () => true;
    let draftOpens = 0;
    plugin.openRelatedDraft = async () => { draftOpens++; };
    button('查找并打开').click(); await flush();
    assert.equal(draftOpens, 1, 'One click locates and opens an existing draft');
    plugin.openRelatedDraft = async () => {throw new Error('发布稿已移动');};
    const staleDraftButton = button('打开稿件');
    staleDraftButton.click(); await flush();
    assert.equal(staleDraftButton.textContent, '查找并打开');
    plugin.hasRelatedDraft = async () => false;
    staleDraftButton.click(); await flush();
    assert.equal(staleDraftButton.textContent, '创建稿件');
    plugin.preparePublish = async () => {throw new Error('创建失败');};
    staleDraftButton.click(); await flush();
    assert.equal(staleDraftButton.textContent, '查找并打开');
    plugin.hasRelatedDraft = async () => {throw new Error('检查失败');};
    staleDraftButton.click(); await flush();
    assert.equal(staleDraftButton.textContent, '查找并打开');
    const retainedButton = button('打开当前文章');
    retainedButton.focus();
    listeners.get('modify')!(files[1]); listeners.get('modify')!(files[1]); listeners.get('modify')!(files[1]);
    assert.equal(button('打开当前文章'), retainedButton);
    await new Promise(resolve => setTimeout(resolve, 250));
    assert.equal(button('打开当前文章'), retainedButton, 'Body-only saves retain action elements');
    assert.equal(dom.window.document.activeElement, retainedButton, 'Body-only saves preserve focus');
    button('固定稿件').click(); await flush();
    active = files[0]; listeners.get('file-open')!(active); await flush();
    assert.equal(view.getState().path, 'b.md');
    assert.equal(view.getState().pinned, true);
    button('取消固定').click(); await flush();
    assert.equal(view.getState().path, 'a.md');
    active = null; listeners.get('file-open')!(null); await flush();
    assert.match(root.textContent, /打开一篇 Markdown/);
    button('Hexo 管理后台').click(); await flush(); assert.equal(opened, 2);
    // Custom workbenches emit file-open(null), but still have a bound article.
    app.workspace.activeLeaf = { view:{ getViewType:() => WECHAT_VIEW, getState:() => ({path:'b.md'}) } };
    listeners.get('file-open')!(null); await flush();
    assert.equal(view.getState().path, 'b.md');
    button('固定稿件').click(); await flush();
    await view.followFile(files[0]);
    assert.equal(view.getState().path, 'b.md');
    await view.onClose();
    active = files[0];
    await view.setState({path:'b.md',pinned:true}, {} as any);
    await view.onOpen();
    assert.deepEqual(view.getState(), {path:'b.md',pinned:true});
    await view.onClose();

    const changes = [
      {imagesOnly: false, status: 'ready'}, {imagesOnly: true, status: 'ready'}, {imagesOnly: true, status: 'already'},
    ].map(change => ({...change, start: 0, targetText: [], replacement: ['新增']}));
    const target = {location: {platform: {name: '知乎'}, path: '知乎/稿件.md'}, snapshot: '原文', changes};
    const session = {targets: [target], assertFresh: async () => {}, dispose: () => {},
      preview: async (_target: unknown, indices: Set<number>) => {
        assert.deepEqual([...indices], [1]);
        return {target, selected: [changes[1]], assets: [], body: '新图'};
      }};
    const modal = new DraftSyncModal(app, session as any, async () => { throw new Error('写入失败'); }, () => {});
    Object.assign(modal, {contentEl: root, modalEl: root});
    modal.onOpen();
    const mode = root.querySelector('select') as HTMLSelectElement;
    mode.value = 'images'; mode.dispatchEvent(new dom.window.Event('change', {bubbles: true}));
    (root.querySelector('[aria-label="同步到知乎"]') as HTMLInputElement).click();
    button('预览所选改动').click(); await flush();
    assert.equal(button('确认同步到所选稿件').disabled, false);
    button('确认同步到所选稿件').click(); await flush();
    assert.match(root.textContent, /写入失败/);
    assert.deepEqual(Array.from(root.querySelectorAll('summary input'), (input: any) => input.disabled), [true, false, true]);
    assert.equal(button('确认同步到所选稿件').disabled, true);
    modal.onClose();

    // Two workbenches can share one plugin. Reserve the account before saving local defaults.
    let rejectLocalSave!: (error: Error) => void;
    const account = {hasWechatCredentials: () => true, wechatSyncInProgress: false};
    const syncingView = () => Object.assign(Object.create(WechatView.prototype), {
      contentEl: dom.window.document.createElement('div'), plugin: account, file: files[0],
      snapshot: '---\ntitle: 旧标题\n---\n正文', article: {title: '新标题'},
      cover: {}, prepared: {issues: []}, updateSyncState: () => {},
      saveArticle: () => new Promise<void>((_, reject) => { rejectLocalSave = reject; }),
    });
    const firstSync = syncingView().sync();
    assert.equal(account.wechatSyncInProgress, true);
    await assert.rejects(syncingView().sync(), /已有公众号同步任务/);
    rejectLocalSave(new Error('本地保存失败'));
    await assert.rejects(firstSync, /本地保存失败/);
    assert.equal(account.wechatSyncInProgress, false);
  } finally { dom.window.close(); }

  const readinessView = Object.create(WechatView.prototype) as any;
  Object.assign(readinessView, {syncButton: {}, hexoButton: {}, formatButton: {}, busy: false, stale: false, dirty: false, prepared: {issues: []}, cover: {}});
  readinessView.updateSyncState();
  assert.equal(readinessView.syncButton.disabled, false);
  assert.equal(readinessView.hexoButton.disabled, false);
  assert.equal(readinessView.formatButton.disabled, false);
  readinessView.busy = true; readinessView.updateSyncState();
  assert.equal(readinessView.hexoButton.disabled, true);
  assert.equal(readinessView.formatButton.disabled, true);
  readinessView.busy = false; readinessView.updateSyncState();
  assert.equal(readinessView.hexoButton.disabled, false);
  assert.equal(readinessView.formatButton.disabled, false);
  readinessView.dirty = true; readinessView.stale = true; readinessView.cover = undefined;
  readinessView.prepared.issues = ['图片过大']; readinessView.updateSyncState();
  assert.equal(readinessView.syncButton.disabled, true);
  for (const reason of ['尚未保存', '预览待更新', '封面尚未准备好', '图片过大']) assert.ok(readinessView.syncButton.title.includes(reason));
  readinessView.dirty = false; readinessView.stale = false; readinessView.cover = {}; readinessView.prepared.issues = [];
  readinessView.updateSyncState(); assert.equal(readinessView.syncButton.title, '');

  const source = Object.assign(new TFile(), {path:'source.md',extension:'md'});
  const draft = Object.assign(new TFile(), {path:'发布/draft.md',extension:'md'});
  let sourceBody = '---\npub_id: other-id\n---\nWrong source';
  const pluginResolver = Object.create(EasyPub.prototype) as EasyPub;
  let metadataFound=true;
  Object.assign(pluginResolver, {app: {metadataCache: {getFirstLinkpathDest:() => metadataFound?source:null}, vault: {read:async () => sourceBody,getAbstractFileByPath:(p:string)=>p===source.path?source:null}}});
  assert.equal(await pluginResolver.resolvePublishingSource(draft, {pub_id:'draft-id',source_file:'[[source]]'}), null);
  sourceBody = '---\npub_id: draft-id\n---\nOriginal';
  assert.equal(await pluginResolver.resolvePublishingSource(draft, {pub_id:'draft-id',source_file:'[[source]]'}), source);
  metadataFound=false;
  assert.equal(await pluginResolver.resolvePublishingSource(Object.assign(new TFile(),{path:'file:/blog/source/_posts/post.md'}),{pub_id:'draft-id',source_file:'[[source]]'}),source,'Native external drafts resolve Vault-root source associations');
  metadataFound=true;
  sourceBody = '---\npub_id: draft-id\nsource_file: "[[another]]"\n---\nA platform draft';
  assert.equal(await pluginResolver.resolvePublishingSource(draft, {pub_id:'draft-id',source_file:'[[source]]'}), null);

  // Restored workbench tabs must load their real view before binding a draft.
  const deferredPlugin = Object.create(EasyPub.prototype) as EasyPub;
  const deferredLeaf: any = {view: {}, loadIfDeferred: async () => {
    deferredLeaf.view = {bind: async (file: TFile) => { assert.equal(file, draft); }};
  }};
  let revealed = false;
  Object.assign(deferredPlugin, {app: {workspace: {
    getLeavesOfType: (type: string) => type === WECHAT_VIEW ? [deferredLeaf] : [],
    revealLeaf: async (leaf: unknown) => {assert.equal(leaf, deferredLeaf); revealed = true;},
  }}});
  await deferredPlugin.openWechatDraft(draft); assert.equal(revealed, true);
  delete deferredLeaf.loadIfDeferred; // Older hosts expose an already-loaded view.
  await deferredPlugin.openWechatDraft(draft);

  // Opening crop must reject a stale snapshot and release its lock after failed rendering.
  const cropView = Object.create(WechatView.prototype) as any;
  let readCrop = async () => 'changed body';
  const coverBytes = Uint8Array.from([1,2,3]);
  const imageFile = Object.assign(new TFile(),{path:'cover.png',extension:'png'});
  Object.assign(cropView, {cover:{width:1440,height:900,source:'cover.png',localPath:'cover.png',originalHash:wechatHash(coverBytes)}, file:draft, snapshot:'saved body', snapshotPath:draft.path,
    article:{}, version:1, closed:false, busy:false, stale:false, cropSourceStale:false, cropOpening:false,
    plugin:{settings:{wechat:{allowRemoteImages:false}}},
    app:{metadataCache:{getFirstLinkpathDest:()=>imageFile},vault:{read:() => readCrop(),readBinary:async ()=>coverBytes.buffer}}, renderInspector:() => {}});
  cropView.cropSourceStale = true;
  await assert.rejects(cropView.openCrop(), /预览待更新/);
  cropView.cropSourceStale = false;
  await assert.rejects(cropView.openCrop(), /已变化/);
  assert.equal(cropView.cropOpening, false); assert.equal(cropView.cropModal, undefined);
  let resolveCrop!: (text: string) => void;
  readCrop = () => new Promise(resolve => { resolveCrop = resolve; });
  const opening = cropView.openCrop();
  await assert.rejects(cropView.bind(source), /关闭编辑窗口/);
  cropView.version++; resolveCrop('saved body');
  await assert.rejects(opening, /已变化/);
  assert.equal(cropView.cropOpening, false);
  // The platform selector captures the selected note, even if the active editor changes.
  const selectorPlugin = Object.create(EasyPub.prototype) as EasyPub;
  let captured: any, prepared: any;
  Object.assign(selectorPlugin, {app:{workspace:{getActiveFile:() => draft}},
    preparePublish:async (...args: any[]) => { prepared = args; }});
  const selectorOpen = Modal.prototype.open;
  try {
    Modal.prototype.open = function () { captured = this; };
    selectorPlugin.showPlatformSelector(false, source);
    await captured.onSelect(PLATFORMS[0]);
    assert.equal(prepared[2].sourceFile, source);
    selectorPlugin.showPlatformSelector();
    await captured.onSelect(PLATFORMS[0]);
    assert.equal(prepared[2].sourceFile, draft);
  } finally { Modal.prototype.open = selectorOpen; }

  const openOriginal = Modal.prototype.open, closeOriginal = Modal.prototype.close;
  try {
    Modal.prototype.open = () => { throw new Error('render failed'); };
    Modal.prototype.close = function () { Object.assign(this, {contentEl:{empty:() => {}}}); this.onClose(); };
    readCrop = async () => 'saved body';
    cropView.app.vault.readBinary = async () => Uint8Array.from([9,9,9]).buffer;
    await assert.rejects(cropView.openCrop(), /封面图片内容已变化/);
    cropView.app.vault.readBinary = async () => coverBytes.buffer;
    await assert.rejects(cropView.openCrop(), /render failed/);
    let cropModal: any, applied = 0;
    Modal.prototype.open = function () { cropModal = this; };
    cropView.changed = () => { applied++; };
    cropView.stale = true; cropView.dirty = true; // Pending settings alone do not make the image stale.
    await cropView.openCrop();
    const crop = {x:0,y:0,width:1,height:1};
    cropView.app.vault.readBinary = async () => Uint8Array.from([9,9,9]).buffer;
    await assert.rejects(cropModal.apply(crop,crop,()=>{}), /封面图片内容已变化/);
    assert.equal(applied,0);
    cropView.app.vault.readBinary = async () => coverBytes.buffer;
    await assert.rejects(cropModal.apply(crop,crop,()=>{throw new Error('closed');}), /closed/);
    assert.equal(applied,0);
    await cropModal.apply(crop,crop,()=>{}); assert.equal(applied,1);
    cropModal.close();

    assert.equal(cropView.cropOpening, false); assert.equal(cropView.cropModal, undefined);
  } finally { Modal.prototype.open = openOriginal; Modal.prototype.close = closeOriginal; }

  // Closing a formatting preview during IO must cancel before replacement,
  // while retaining a complete recoverable backup and cleaning temporary files.
  const directory = await mkdtemp(path.join(os.tmpdir(), 'easypub-format-'));
  try {
    const target = path.join(directory, 'post.md'), backups = path.join(directory, 'backups');
    await writeFile(target, 'before');
    await assert.rejects(writePublishedFile(target, 'after', 'before', backups, () => { throw new Error('cancelled'); }), /cancelled/);
    assert.equal(await readFile(target, 'utf8'), 'before');
    const entries = await readdir(backups);
    assert.equal(entries.length, 1); assert.equal(await readFile(path.join(backups, entries[0]), 'utf8'), 'before');
    assert.deepEqual((await readdir(directory)).sort(), ['backups', 'post.md']);
    await assert.rejects(writePublishedFile(target, 'after', 'stale', backups), /修改|changed/i);
    assert.equal(await readFile(target, 'utf8'), 'before');
  } finally { await rm(directory, { recursive:true, force:true }); }
  // Fault injection: mutate the source only after the backup is durable.
  // Exercise formatHexoArticle -> PublishStore -> the real atomic writer.
  const blog = await mkdtemp(path.join(os.tmpdir(),'easypub-source-race-'));
  const originalLink = fs.link, formatOpen = HexoFormatModal.prototype.open;
  try {
    await writeFile(path.join(blog,'_config.yml'),'title: Test\n');
    const target = path.join(blog,'post.md');
    const original = '---\npub_id: source-race\n---\n甲\n乙\n';
    await writeFile(target,original);
    let text = '---\npub_id: source-race\n---\nSource';
    const file = Object.assign(new TFile(),{path:'source.md',extension:'md'});
    const plugin = Object.create(EasyPub.prototype) as EasyPub;
    plugin.settings = normalizeSettings({hexoRepoPath:blog});
    Object.assign(plugin,{app:{vault:{read:async()=>text,on:()=>({}),offref:()=>{}},workspace:{getActiveFile:()=>file}}});
    plugin.findArticleByPubId = async () => target;
    let modal: any;
    HexoFormatModal.prototype.open = function () {modal=this;};
    await plugin.formatHexoArticle(file);
    fs.link = async (...args: Parameters<typeof fs.link>) => {
      await originalLink(...args);
      if (String(args[1]).endsWith('.bak')) text += '\nEdited during backup';
    };
    await assert.rejects(modal.apply(()=>{}), /原稿内容已变化/);
    assert.equal(await readFile(target,'utf8'),original);
    const backups = await readdir(path.join(blog,'.easy-pub-backups'));
    assert.equal(backups.length,1);
    assert.equal(await readFile(path.join(blog,'.easy-pub-backups',backups[0]),'utf8'),original);
    assert.equal((await readdir(blog)).some(name=>name.endsWith('.tmp')||name.endsWith('.lock')),false);
  } finally { fs.link=originalLink; HexoFormatModal.prototype.open=formatOpen; await rm(blog,{recursive:true,force:true}); }
  console.log('Publishing workbench: context restore, source identity, selector target, crop lifecycle and formatting cancellation passed');
}
