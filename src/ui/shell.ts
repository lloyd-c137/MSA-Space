// The visitor interface: loading, welcome, unified topbar, maps, left-side drawers, room card, route bar, guided
// tour panel and help. Plain DOM; every action is handed to main.ts, which owns the state.
import { CATEGORIES, WALKING_SPEED } from '../config/tour';
import type { PushMode, WallFitMode } from '../dev/wallStorage';
import type { DevWallState } from '../dev/wallTextureManager';
import type { Destination } from '../tour/directory';
import { searchDirectory } from '../tour/directory';
import type { CampusRoom, Point2 } from '../world/roomIndex';

import { icon } from './icons';

export type TourAction = 'next' | 'previous' | 'restart' | 'end' | 'auto' | 'jump';

export type DevHandlers = {
    toggle: () => void;
    upload: (wallId: string, file: File) => void;
    update: (wallId: string, patch: { fit?: WallFitMode; tileScale?: number; flipX?: boolean }) => void;
    remove: (wallId: string) => void;
    clearAll: () => void;
    focusWall: (wallId: string) => void;
    syncNow: () => void;
    pullLatest: () => void;
    setAutoSync: (enabled: boolean) => void;
    setPushMode: (mode: PushMode) => void;
};

export type ShellHandlers = {
    start: (mode: 'walk' | 'tour' | 'dev') => void;
    /** Walk the canvas (desktop: lock the pointer). */
    resume: () => void;
    navigate: (destination: Destination, auto: boolean) => void;
    teleport: (destination: Destination) => void;
    toggleAuto: () => void;
    endRoute: () => void;
    toggleOverview: () => void;
    mapPick: (clientX: number, clientY: number) => void;
    tour: (action: TourAction, index?: number) => void;
    panelChanged: (open: boolean) => void;
    /** Optional straight-line distance (m) from the visitor to a world point. */
    distanceTo?: (point: Point2) => number;
    dev?: DevHandlers;
};

export type TourView = {
    stops: readonly Destination[];
    index: number;
    auto: boolean;
    arrived: boolean;
    note: string;
};

const BRAND_MARK = '/assets/branding/moonshot-mark.png';

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, className = '', text?: string) => {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
};

const minutes = (metres: number) => {
    const m = Math.max(1, Math.round(metres / WALKING_SPEED / 60));
    return `约 ${m} 分钟`;
};

const formatDistance = (metres: number) => {
    const rounded = Math.max(1, Math.round(metres));
    return `${rounded} 米`;
};

export const isTouch = () => matchMedia('(pointer: coarse)').matches;

export const createShell = (handlers: ShellHandlers) => {
    document.body.classList.add('is-welcome');

    const root = document.getElementById('ui')!;
    const touch = isTouch();
    const shortcut = (key: string) => (touch ? '' : `<span class="shortcut">${key}</span>`);

    root.innerHTML = `
        <div class="loading" id="loading">
            <div class="loading-card">
                <div class="loading-head">
                    <img class="brand-mark" src="${BRAND_MARK}" alt="" />
                    <div>
                        <p class="eyebrow">MOONSHOT ACADEMY · FF-01</p>
                        <h1>MSA Space<span>探月校园 3D 导览</span></h1>
                    </div>
                </div>
                <div class="bar"><i id="loading-fill"></i></div>
                <p class="loading-label" id="loading-label">正在准备校园…</p>
            </div>
        </div>
        <div class="welcome" id="welcome" hidden>
            <div class="welcome-card">
                <div class="welcome-brand">
                    <img class="brand-mark" src="${BRAND_MARK}" alt="" />
                    <p class="eyebrow">MOONSHOT ACADEMY · FF-01</p>
                </div>
                <h1>欢迎来到探月学院</h1>
                <p class="lead">在三维校园里自由走动，搜索任何一个公共空间，沿着地面导视箭头前往，或者跟随导览一站站参观。</p>
                <div class="welcome-actions">
                    <button class="primary" data-start="tour">${icon('tour')}<span>跟随导览<small>推荐首次参观</small></span></button>
                    <button data-start="walk">${icon('walk')}<span>自由漫游<small>从南入口出发</small></span></button>
                </div>
                <button class="welcome-dev" data-start="dev">${icon('dev')}<span><b>开发者模式</b><small>点击校园内任意墙面上传与管理贴图</small></span><em>进入</em></button>
                <div class="controls" id="welcome-controls"></div>
                <p class="fineprint">三维场景依据校园图纸推断生成，尺寸与布置仅供参考，并非实测。</p>
            </div>
        </div>
        <header class="topbar">
            <div class="topbar-pill">
                <div class="brand">
                    <img class="brand-mark" src="${BRAND_MARK}" alt="" />
                    <div class="brand-text"><b>MSA Space</b><span>探月校园导览</span></div>
                </div>
                <span class="topbar-divider" aria-hidden="true"></span>
                <div class="place" id="place" aria-live="polite"><small>当前位置</small><b>南入口</b></div>
            </div>
        </header>
        <button class="dock" id="dock" aria-label="打开全图"><canvas id="dock-map"></canvas><span>N</span></button>
        <div class="lock-hint" id="lock-hint" hidden><span class="lock-hint-dot" aria-hidden="true"></span><span>点击画面继续漫游 · 按 Esc 释放鼠标</span></div>
        <div class="dev-banner" id="dev-banner" hidden><span class="lock-hint-dot" aria-hidden="true"></span><span>开发者模式 · 点击任意墙面上传贴图</span><button class="soft" id="dev-exit">退出</button></div>
        <section class="route" id="route" hidden>
            <span class="route-badge">${icon('route')}</span>
            <div class="route-info"><small id="route-label">前往</small><b id="route-name"></b><span id="route-meta"></span></div>
            <div class="route-actions">
                <button class="primary" id="route-auto">带我走</button>
                <button class="icon" id="route-end" aria-label="结束导航">${icon('close')}</button>
            </div>
        </section>
        <nav class="toolbar" id="toolbar" aria-label="主工具栏">
            <button data-action="search">${icon('search')}<span>搜索</span>${shortcut('F')}</button>
            <button data-action="tour">${icon('tour')}<span>导览</span></button>
            <button data-action="overview" id="overview-button">${icon('overview')}<span>俯视</span>${shortcut('V')}</button>
            <button data-action="map">${icon('map')}<span>全图</span>${shortcut('M')}</button>
            <button data-action="dev" id="dev-button" hidden>${icon('dev')}<span>开发</span></button>
            <button data-action="help">${icon('help')}<span>帮助</span></button>
        </nav>
        <aside class="panel" id="search-panel" hidden>
            <header><h2>你想去哪里？</h2><button class="icon" data-close aria-label="关闭">${icon('close')}</button></header>
            <label class="search-field">${icon('search')}<input id="search-input" type="search" placeholder="输入房间号或名称，如 S407、图书馆" autocomplete="off" /></label>
            <div class="chips" id="chips"></div>
            <ol class="results" id="results"></ol>
        </aside>
        <aside class="panel" id="tour-panel" hidden>
            <header><h2>校园导览</h2><button class="icon" data-close aria-label="关闭">${icon('close')}</button></header>
            <div class="tour-now" id="tour-now"></div>
            <div class="tour-actions">
                <button id="tour-previous">上一站</button>
                <button class="primary" id="tour-next">下一站</button>
            </div>
            <label class="toggle"><span>自动带我走完全程</span><input type="checkbox" id="tour-auto" /></label>
            <ol class="stops" id="stops"></ol>
            <div class="panel-footer"><button class="text" id="tour-end">结束导览</button></div>
        </aside>
        <aside class="panel" id="dev-panel" hidden>
            <header><h2>开发者 · 墙面贴图</h2><button class="icon" data-close aria-label="关闭">${icon('close')}</button></header>
            <div class="dev-body" id="dev-body"></div>
        </aside>
        <aside class="panel" id="help-panel" hidden>
            <header><h2>怎么操作</h2><button class="icon" data-close aria-label="关闭">${icon('close')}</button></header>
            <div class="help" id="help"></div>
        </aside>
        <div class="card" id="card" hidden></div>
        <div class="fullmap" id="fullmap" hidden>
            <header class="fullmap-header">
                <div class="fullmap-title">
                    <h2>FF-01 校园平面图</h2>
                    <span class="fullmap-compass">${icon('compass')}上北下南</span>
                </div>
                <button class="icon" data-close aria-label="关闭全图">${icon('close')}</button>
            </header>
            <div class="fullmap-stage"><canvas id="full-map"></canvas></div>
            <p class="fullmap-footer">点击地图上的任意公共空间查看详情与导航</p>
        </div>
        <div class="joystick" id="joystick" hidden><i></i></div>
        <div class="toast" id="toast" role="status"></div>
        <div class="error" id="error" hidden></div>`;

    const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
    const panels = ['search-panel', 'tour-panel', 'dev-panel', 'help-panel'].map((id) => $(id));
    const fullmap = $('fullmap');
    const card = $('card');
    let directory: Destination[] = [];
    let category = 'highlights';
    let toastTimer = 0;
    let tourView: TourView | null = null;
    let overviewActive = false;
    let devActive = false;
    let lastRouteInfo: { name: string; code: string; remaining: number; auto: boolean; arrived: boolean } | null = null;

    const syncToolbarState = () => {
        const activeAction = !fullmap.hidden
            ? 'map'
            : !$('search-panel').hidden
              ? 'search'
              : !$('tour-panel').hidden
                ? 'tour'
                : !$('dev-panel').hidden
                  ? 'dev'
                  : !$('help-panel').hidden
                    ? 'help'
                    : overviewActive
                      ? 'overview'
                      : null;
        root.querySelectorAll<HTMLButtonElement>('#toolbar [data-action]').forEach((button) => {
            const action = button.dataset.action;
            const isActive = action === activeAction || (action === 'dev' && devActive);
            button.classList.toggle('active', isActive);
        });
        $('dev-button').hidden = !devActive;
        $('dev-banner').hidden = !devActive || !$('dev-panel').hidden || !card.hidden || !fullmap.hidden;
    };

    const syncRouteVisibility = () => {
        const bar = $('route');
        // Avoid redundant "arrived" banner when the tour panel is already open and showing arrival.
        const redundantTourArrival = !!(lastRouteInfo?.arrived && !$('tour-panel').hidden);
        bar.hidden = !lastRouteInfo || redundantTourArrival;
    };

    const anyOpen = () => panels.some((panel) => !panel.hidden) || !fullmap.hidden || !card.hidden;
    const changed = () => {
        syncToolbarState();
        syncRouteVisibility();
        handlers.panelChanged(anyOpen());
    };
    const closeAll = () => {
        for (const panel of panels) panel.hidden = true;
        fullmap.hidden = true;
        card.hidden = true;
        changed();
    };
    const openPanel = (id: string) => {
        const panel = $(id);
        const wasHidden = panel.hidden;
        closeAll();
        panel.hidden = !wasHidden;
        if (id === 'search-panel' && !panel.hidden) renderResults();
        changed();
        return !panel.hidden;
    };
    root.querySelectorAll<HTMLElement>('[data-close]').forEach((button) =>
        button.addEventListener('click', () => {
            closeAll();
        })
    );

    // Welcome.
    $('welcome-controls').innerHTML = touch
        ? '<span>左半屏拖动行走 · 右半屏拖动转头 · 双击右半屏跳跃</span>'
        : `<span class="control-group"><kbd>W</kbd><kbd>A</kbd><kbd>S</kbd><kbd>D</kbd> 行走</span>
           <span class="control-group"><kbd>Shift</kbd> 快走</span>
           <span class="control-group"><kbd>Space</kbd> 跳跃</span>
           <span class="control-group"><kbd>Esc</kbd> 释放鼠标</span>`;
    root.querySelectorAll<HTMLButtonElement>('[data-start]').forEach((button) =>
        button.addEventListener('click', () => {
            $('welcome').hidden = true;
            document.body.classList.remove('is-welcome');
            handlers.start(button.dataset.start as 'walk' | 'tour' | 'dev');
        })
    );
    $('help').innerHTML = `
        <h3>${touch ? '触屏操作' : '键盘与鼠标'}</h3>
        <ul>${
            touch
                ? '<li>左半屏按住拖动：行走</li><li>右半屏拖动：转头环视</li><li>右半屏双击：跳跃</li>'
                : '<li><kbd>W</kbd> <kbd>A</kbd> <kbd>S</kbd> <kbd>D</kbd> 或方向键：行走，<kbd>Shift</kbd> 快走，<kbd>Space</kbd> 跳跃</li><li>鼠标：转头环视（点击画面锁定，按 <kbd>Esc</kbd> 释放）</li><li>快捷键：<kbd>F</kbd> 搜索 · <kbd>M</kbd> 全图 · <kbd>V</kbd> 俯视 / 漫游</li>'
        }</ul>
        <h3>找路与带路</h3>
        <ul><li>在「搜索」中选择任意空间，地面会出现导视箭头，终点会有光柱标记。</li><li>点击「带我走」自动沿走廊步行前往，任意手动操作会立即接管。</li><li>点击「瞬移」可直接到达该空间。</li></ul>
        <h3>俯视模式</h3>
        <ul><li>掀开屋顶俯瞰整层校园：拖动旋转，滚轮或双指缩放，右键或双指平移，点击任意空间查看详情。</li></ul>
        <p class="fineprint">三维场景依据校园图纸推断生成，房间尺寸、家具与布置仅供参考。部分设备与办公用房不对外展示。</p>`;

    // Toolbar.
    root.querySelectorAll<HTMLButtonElement>('[data-action]').forEach((button) =>
        button.addEventListener('click', () => {
            const action = button.dataset.action;
            if (action === 'search') {
                if (openPanel('search-panel')) setTimeout(() => $('search-input').focus(), 40);
            } else if (action === 'tour') {
                if (!tourView) handlers.tour('restart');
                openPanel('tour-panel');
            } else if (action === 'help') openPanel('help-panel');
            else if (action === 'map') {
                const wasHidden = fullmap.hidden;
                closeAll();
                fullmap.hidden = !wasHidden;
                changed();
            } else if (action === 'overview') handlers.toggleOverview();
            else if (action === 'dev') handlers.dev?.toggle();
        })
    );
    $('dev-exit').addEventListener('click', () => handlers.dev?.toggle());
    $('dock').addEventListener('click', () => {
        closeAll();
        fullmap.hidden = false;
        changed();
    });
    $<HTMLCanvasElement>('full-map').addEventListener('click', (event) =>
        handlers.mapPick(event.clientX, event.clientY)
    );

    // Search.
    const chips = $('chips');
    for (const c of CATEGORIES) {
        const chip = el('button', 'chip', c.label);
        chip.dataset.category = c.id;
        chip.addEventListener('click', () => {
            category = c.id;
            ($('search-input') as HTMLInputElement).value = '';
            renderResults();
        });
        chips.append(chip);
    }
    const resultItem = (item: Destination) => {
        const li = el('li');
        const button = el('button', 'result');
        const main = el('span', 'result-main');
        const name = el('span', 'result-name');
        if (item.code) name.append(el('em', '', item.code));
        name.append(item.name);
        main.append(name, el('small', '', item.kindLabel || item.english || ''));
        button.append(main);
        const dist = handlers.distanceTo?.(item.arrival);
        if (dist !== undefined && Number.isFinite(dist)) {
            button.append(el('span', 'result-dist', formatDistance(dist)));
        }
        button.addEventListener('click', () => showDestination(item));
        li.append(button);
        return li;
    };
    const renderResults = () => {
        const query = ($('search-input') as HTMLInputElement).value.trim();
        chips
            .querySelectorAll<HTMLElement>('.chip')
            .forEach((chip) => chip.classList.toggle('on', !query && chip.dataset.category === category));
        const list = query
            ? searchDirectory(directory, query)
            : category === 'highlights'
              ? directory.filter((item) => item.highlight)
              : directory.filter((item) => item.category === category);
        const results = $('results');
        results.replaceChildren(...list.slice(0, 80).map(resultItem));
        if (!list.length) results.append(el('li', 'empty', '没有找到这个空间，试试房间号（如 S407）或名称。'));
    };
    $('search-input').addEventListener('input', renderResults);
    $('search-input').addEventListener('keydown', (event) => {
        if (event.key === 'Enter') {
            const query = ($('search-input') as HTMLInputElement).value.trim();
            const first = searchDirectory(directory, query)[0];
            if (first) showDestination(first);
        }
        event.stopPropagation();
    });

    // Room card.
    const showDestination = (item: Destination, here = false) => {
        for (const panel of panels) panel.hidden = true;
        fullmap.hidden = true;
        card.hidden = false;
        card.innerHTML = '';
        const head = el('div', 'card-head');
        const left = el('div');
        const metaRow = el('div', 'card-meta-row');
        if (item.kindLabel) metaRow.append(el('span', 'card-tag', item.kindLabel));
        const dist = handlers.distanceTo?.(item.arrival);
        if (!here && dist !== undefined && Number.isFinite(dist) && dist > 2) {
            metaRow.append(el('span', 'card-dist', `距此约 ${formatDistance(dist)} · ${minutes(dist)}`));
        }
        left.append(metaRow);
        const title = el('h3');
        if (item.code) title.append(el('em', '', item.code));
        title.append(item.name);
        left.append(title);
        if (item.english) left.append(el('p', 'english', item.english));
        const close = el('button', 'icon');
        close.setAttribute('aria-label', '关闭');
        close.innerHTML = icon('close');
        close.addEventListener('click', () => {
            card.hidden = true;
            changed();
        });
        head.append(left, close);
        const blurb = el('p', 'blurb', here ? `你现在就在这里。${item.blurb}` : item.blurb);
        const actions = el('div', 'card-actions');
        const go = el('button', 'primary', '导航过去');
        go.addEventListener('click', () => {
            card.hidden = true;
            changed();
            handlers.navigate(item, false);
        });
        const auto = el('button', 'soft', '带我走');
        auto.addEventListener('click', () => {
            card.hidden = true;
            changed();
            handlers.navigate(item, true);
        });
        const jump = el('button', '', '瞬移');
        jump.addEventListener('click', () => {
            card.hidden = true;
            changed();
            handlers.teleport(item);
        });
        actions.append(go, auto, jump);
        card.append(head, blurb, actions);
        changed();
    };

    // Route bar.
    $('route-auto').addEventListener('click', () => handlers.toggleAuto());
    $('route-end').addEventListener('click', () => handlers.endRoute());

    // Tour.
    $('tour-next').addEventListener('click', () => handlers.tour('next'));
    $('tour-previous').addEventListener('click', () => handlers.tour('previous'));
    $('tour-end').addEventListener('click', () => {
        handlers.tour('end');
        closeAll();
    });
    $<HTMLInputElement>('tour-auto').addEventListener('change', () => handlers.tour('auto'));

    // Desktop: clicking the hint resumes walking.
    $('lock-hint').addEventListener('click', () => handlers.resume());

    // Developer Mode panel renderer.
    const renderDev = (state: DevWallState) => {
        devActive = state.enabled;
        const body = $('dev-body');
        body.innerHTML = '';

        // GitHub sync bar.
        const syncCard = el('div', 'dev-sync-card');
        const syncHead = el('div', 'dev-sync-head');
        const statusEl = el('div', 'dev-sync-status');
        const dot = el(
            'i',
            state.sync.syncing
                ? 'sync-dot busy'
                : !state.sync.bridgeOnline || !state.sync.available
                  ? 'sync-dot off'
                  : state.sync.pendingCount > 0
                    ? 'sync-dot pending'
                    : 'sync-dot ok'
        );
        const statusText = state.sync.syncing
            ? '正在同步 GitHub…'
            : !state.sync.bridgeOnline
              ? '离线模式（仅本地保存）'
              : !state.sync.available
                ? '未关联 GitHub 远程仓库'
                : state.sync.pendingCount > 0
                  ? `待同步 ${state.sync.pendingCount} 处 · ${state.sync.branch}`
                  : `已同步 · ${state.sync.branch}`;
        statusEl.append(dot, el('span', '', statusText));
        syncHead.append(statusEl);
        syncCard.append(syncHead);

        if (state.sync.bridgeOnline && state.sync.available) {
            const syncBtns = el('div', 'dev-actions');
            const syncBtn = el(
                'button',
                state.sync.pendingCount > 0 ? 'primary' : 'soft',
                state.sync.syncing ? '同步中…' : '立即同步'
            );
            syncBtn.disabled = state.sync.syncing;
            syncBtn.addEventListener('click', () => handlers.dev?.syncNow());
            const pullBtn = el('button', '', '拉取最新');
            pullBtn.disabled = state.sync.syncing;
            pullBtn.addEventListener('click', () => handlers.dev?.pullLatest());
            syncBtns.append(syncBtn, pullBtn);
            syncCard.append(syncBtns);

            const autoRow = el('label', 'toggle dev-sync-toggle');
            const autoInput = el('input');
            autoInput.type = 'checkbox';
            autoInput.checked = state.sync.autoSync;
            autoInput.addEventListener('change', () => handlers.dev?.setAutoSync(autoInput.checked));
            autoRow.append(el('span', '', '贴图后自动同步到 GitHub'), autoInput);
            syncCard.append(autoRow);

            const modeSeg = el('div', 'segmented segmented-2');
            for (const [mode, label] of [
                ['direct', '直推主分支'],
                ['pr', 'PR 审核分支']
            ] as const) {
                const btn = el('button', state.sync.pushMode === mode ? 'on' : '', label);
                btn.addEventListener('click', () => handlers.dev?.setPushMode(mode));
                modeSeg.append(btn);
            }
            syncCard.append(modeSeg);

            if (state.sync.prUrl) {
                const prLink = el('a', 'dev-pr-link', '打开 GitHub 创建 Pull Request →');
                prLink.href = state.sync.prUrl;
                prLink.target = '_blank';
                prLink.rel = 'noopener noreferrer';
                syncCard.append(prLink);
            } else if (state.sync.lastMessage) {
                syncCard.append(el('p', 'dev-sync-msg', state.sync.lastMessage));
            }
        }
        body.append(syncCard);

        if (!state.selected) {
            const empty = el('div', 'dev-empty');
            empty.innerHTML = `<strong>点击任意一面墙开始贴图</strong>在 3D 场景中移动鼠标可高亮墙面，左键点击选中后即可上传图片（共识别 ${state.totalWalls} 面可编辑墙体）。`;
            body.append(empty);
        } else {
            const wall = state.selected;
            const rec = state.selectedRecord;
            const box = el('div', 'dev-wall-card');
            const head = el('div', 'dev-wall-head');
            head.append(
                el('span', 'dev-wall-id', `${wall.id} · ${wall.facingLabel}`),
                el('span', 'dev-wall-dims', `${wall.width.toFixed(2)}m × ${wall.height.toFixed(2)}m`)
            );
            box.append(head);

            if (rec) {
                const preview = el('img', 'dev-preview');
                preview.src = rec.imageUrl;
                preview.alt = rec.fileName;
                box.append(preview);
            }

            const fileInput = el('input');
            fileInput.type = 'file';
            fileInput.accept = 'image/*';
            fileInput.hidden = true;
            fileInput.addEventListener('change', () => {
                const file = fileInput.files?.[0];
                if (file) handlers.dev?.upload(wall.id, file);
                fileInput.value = '';
            });

            const drop = el('div', 'dev-dropzone');
            drop.innerHTML = `${icon('upload')}<span>${rec ? `已上传：${rec.fileName}（点击或拖入更换）` : '点击选择图片，或直接拖到此处上传'}</span>`;
            drop.addEventListener('click', () => fileInput.click());
            drop.addEventListener('dragover', (event) => {
                event.preventDefault();
                drop.classList.add('drag');
            });
            drop.addEventListener('dragleave', () => drop.classList.remove('drag'));
            drop.addEventListener('drop', (event) => {
                event.preventDefault();
                drop.classList.remove('drag');
                const file = event.dataTransfer?.files?.[0];
                if (file && file.type.startsWith('image/')) handlers.dev?.upload(wall.id, file);
            });
            box.append(fileInput, drop);

            if (rec) {
                const seg = el('div', 'segmented');
                for (const [mode, label] of [
                    ['cover', '等比裁切'],
                    ['fill', '铺满拉伸'],
                    ['tile', '平铺重复']
                ] as const) {
                    const btn = el('button', rec.fit === mode ? 'on' : '', label);
                    btn.addEventListener('click', () => handlers.dev?.update(wall.id, { fit: mode }));
                    seg.append(btn);
                }
                box.append(seg);

                if (rec.fit === 'tile') {
                    const sliderWrap = el('label', 'dev-slider');
                    const sliderHead = el('div', 'dev-slider-head');
                    sliderHead.append(el('span', '', '平铺单元高度'), el('span', '', `${rec.tileScale.toFixed(1)} m`));
                    const range = el('input');
                    range.type = 'range';
                    range.min = '0.4';
                    range.max = '4.0';
                    range.step = '0.1';
                    range.value = String(rec.tileScale);
                    range.addEventListener('input', () => {
                        handlers.dev?.update(wall.id, { tileScale: Number(range.value) });
                    });
                    sliderWrap.append(sliderHead, range);
                    box.append(sliderWrap);
                }

                const flipLabel = el('label', 'toggle');
                flipLabel.style.margin = '0';
                const flipInput = el('input');
                flipInput.type = 'checkbox';
                flipInput.checked = rec.flipX;
                flipInput.addEventListener('change', () => handlers.dev?.update(wall.id, { flipX: flipInput.checked }));
                flipLabel.append(el('span', '', '水平镜像'), flipInput);
                box.append(flipLabel);

                const actions = el('div', 'dev-actions');
                const replaceBtn = el('button', 'soft', '更换贴图');
                replaceBtn.addEventListener('click', () => fileInput.click());
                const removeBtn = el('button', '', '恢复原墙面');
                removeBtn.addEventListener('click', () => handlers.dev?.remove(wall.id));
                actions.append(replaceBtn, removeBtn);
                box.append(actions);
            }
            body.append(box);
        }

        const listHead = el('div', 'dev-section-head');
        listHead.append(el('span', '', `已自定义墙面（${state.records.length}）`));
        if (state.records.length) {
            const clearBtn = el('button', 'text', '清空全部');
            clearBtn.addEventListener('click', () => handlers.dev?.clearAll());
            listHead.append(clearBtn);
        }
        body.append(listHead);

        if (state.records.length) {
            const ul = el('ul', 'dev-list');
            for (const rec of state.records) {
                const li = el('li', `dev-list-item${state.selected?.id === rec.wallId ? ' on' : ''}`);
                const thumb = el('img', 'dev-thumb');
                thumb.src = rec.imageUrl;
                thumb.alt = rec.fileName;
                const infoBtn = el('button', 'dev-list-btn');
                infoBtn.append(el('b', '', rec.fileName), el('small', '', rec.wallId));
                infoBtn.addEventListener('click', () => handlers.dev?.focusWall(rec.wallId));
                const delBtn = el('button', 'icon');
                delBtn.setAttribute('aria-label', '删除贴图');
                delBtn.innerHTML = icon('trash');
                delBtn.addEventListener('click', () => handlers.dev?.remove(rec.wallId));
                li.append(thumb, infoBtn, delBtn);
                ul.append(li);
            }
            body.append(ul);
        }
        syncToolbarState();
    };

    return {
        dockCanvas: $<HTMLCanvasElement>('dock-map'),
        fullCanvas: $<HTMLCanvasElement>('full-map'),
        get fullMapOpen() {
            return !fullmap.hidden;
        },
        get anyOpen() {
            return anyOpen();
        },
        progress(fraction: number, label: string) {
            $('loading-fill').style.width = `${Math.round(Math.max(0.04, Math.min(1, fraction)) * 100)}%`;
            $('loading-label').textContent = label;
        },
        loaded() {
            const loading = $('loading');
            loading.classList.add('done');
            // Wait for loading fade-out before revealing welcome so the two layers never overlap.
            setTimeout(() => {
                loading.hidden = true;
                $('welcome').hidden = false;
            }, 340);
        },
        error(message: string) {
            const box = $('error');
            box.hidden = false;
            box.innerHTML = `<h2>校园没能加载出来</h2><p></p><button class="primary">重新加载</button>`;
            box.querySelector('p')!.textContent = message;
            box.querySelector('button')!.addEventListener('click', () => location.reload());
            $('loading').hidden = true;
        },
        setDirectory(list: Destination[]) {
            directory = list;
            renderResults();
        },
        setPlace(room: CampusRoom | undefined, code: string) {
            const place = $('place');
            place.innerHTML = '';
            place.append(el('small', '', room ? room.kindLabel || '当前位置' : '当前位置'));
            const name = el('b');
            if (code) name.append(el('em', '', code));
            name.append(room ? room.name : '公共走廊');
            place.append(name);
        },
        toast(message: string, seconds = 3) {
            const toast = $('toast');
            toast.textContent = message;
            toast.classList.add('show');
            clearTimeout(toastTimer);
            toastTimer = window.setTimeout(() => toast.classList.remove('show'), seconds * 1000);
        },
        showDestination,
        closeAll,
        openSearch() {
            if (openPanel('search-panel')) setTimeout(() => $('search-input').focus(), 40);
        },
        openTour() {
            closeAll();
            $('tour-panel').hidden = false;
            changed();
        },
        openDev() {
            closeAll();
            $('dev-panel').hidden = false;
            changed();
        },
        setDevState(state: DevWallState) {
            renderDev(state);
        },
        toggleFullMap() {
            const wasHidden = fullmap.hidden;
            closeAll();
            fullmap.hidden = !wasHidden;
            changed();
        },
        route(info: { name: string; code: string; remaining: number; auto: boolean; arrived: boolean } | null) {
            lastRouteInfo = info;
            syncRouteVisibility();
            if (!info) return;
            $('route-label').textContent = info.arrived ? '已到达' : info.auto ? '正在带你前往' : '前往';
            $('route-name').textContent = `${info.code ? `${info.code} ` : ''}${info.name}`;
            $('route-meta').textContent = info.arrived
                ? ''
                : `${formatDistance(info.remaining)} · ${minutes(info.remaining)}`;
            const auto = $('route-auto');
            auto.textContent = info.auto ? '停下' : '带我走';
            auto.hidden = info.arrived;
        },
        mode(overview: boolean) {
            overviewActive = overview;
            const button = $('overview-button');
            button.innerHTML = overview
                ? `${icon('walk')}<span>漫游</span>${shortcut('V')}`
                : `${icon('overview')}<span>俯视</span>${shortcut('V')}`;
            document.body.classList.toggle('overview', overview);
            syncToolbarState();
        },
        lockHint(show: boolean) {
            $('lock-hint').hidden = !show;
        },
        joystick(visible: boolean, base?: [number, number], stick?: [number, number]) {
            const pad = $('joystick');
            pad.hidden = !visible;
            if (visible && base && stick) {
                pad.style.left = `${base[0]}px`;
                pad.style.top = `${base[1]}px`;
                const knob = pad.firstElementChild as HTMLElement;
                knob.style.transform = `translate(${stick[0] - base[0]}px, ${stick[1] - base[1]}px)`;
            }
        },
        tour(view: TourView | null) {
            tourView = view;
            const now = $('tour-now');
            const stops = $('stops');
            if (!view) {
                now.innerHTML = '';
                stops.replaceChildren();
                syncRouteVisibility();
                return;
            }
            const stop = view.stops[view.index];
            now.innerHTML = `<small>第 ${view.index + 1} / ${view.stops.length} 站${view.arrived ? ' · 已到达' : ''}</small><h3>${
                stop.code ? `<em>${stop.code}</em>` : ''
            }${stop.name}</h3><p></p>`;
            now.querySelector('p')!.textContent = view.note;
            ($('tour-auto') as HTMLInputElement).checked = view.auto;
            ($('tour-next') as HTMLButtonElement).textContent =
                view.index >= view.stops.length - 1 && view.arrived ? '完成' : view.arrived ? '下一站' : '前往本站';
            ($('tour-previous') as HTMLButtonElement).disabled = view.index === 0;
            stops.replaceChildren(
                ...view.stops.map((item, index) => {
                    const li = el('li', index < view.index ? 'done' : index === view.index ? 'current' : '');
                    const btn = el('button', 'stop-btn');
                    btn.append(el('span', 'dot', String(index + 1)), el('span', '', item.name));
                    btn.addEventListener('click', () => handlers.tour('jump', index));
                    li.append(btn);
                    return li;
                })
            );
            syncRouteVisibility();
        }
    };
};

export type Shell = ReturnType<typeof createShell>;
