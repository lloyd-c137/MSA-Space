// The visitor interface: loading, welcome, location plate, maps, directory search, room card, route bar, guided
// tour panel and help. Plain DOM; every action is handed to main.ts, which owns the state.
import { CATEGORIES } from '../config/tour';
import type { Destination } from '../tour/directory';
import { searchDirectory } from '../tour/directory';
import type { CampusRoom } from '../world/roomIndex';

export type ShellHandlers = {
    start: (mode: 'walk' | 'tour') => void;
    /** Walk the canvas (desktop: lock the pointer). */
    resume: () => void;
    navigate: (destination: Destination, auto: boolean) => void;
    teleport: (destination: Destination) => void;
    toggleAuto: () => void;
    endRoute: () => void;
    toggleOverview: () => void;
    mapPick: (clientX: number, clientY: number) => void;
    tour: (action: 'next' | 'previous' | 'restart' | 'end' | 'auto') => void;
    panelChanged: (open: boolean) => void;
};

export type TourView = {
    stops: readonly Destination[];
    index: number;
    auto: boolean;
    arrived: boolean;
    note: string;
};

const ICONS: Record<string, string> = {
    search: '<path d="M10.5 4a6.5 6.5 0 1 0 4 11.6l4.2 4.2 1.4-1.4-4.2-4.2A6.5 6.5 0 0 0 10.5 4Zm0 2a4.5 4.5 0 1 1 0 9 4.5 4.5 0 0 1 0-9Z"/>',
    tour: '<path d="M12 2a7 7 0 0 0-7 7c0 5 7 13 7 13s7-8 7-13a7 7 0 0 0-7-7Zm0 4.5A2.5 2.5 0 1 1 12 11.5 2.5 2.5 0 0 1 12 6.5Z"/>',
    overview:
        '<path d="M12 3 2 8l10 5 10-5-10-5Zm-7.8 8.6L2 12.7l10 5 10-5-2.2-1.1L12 15.5l-7.8-3.9Zm0 4L2 16.7l10 5 10-5-2.2-1.1L12 19.5l-7.8-3.9Z"/>',
    walk: '<path d="M13 4a2 2 0 1 1-4 0 2 2 0 0 1 4 0Zm-3.4 4.2 2.9-.7 2.2 3.4 2.8 1-.6 1.9-3.4-1.2-.9-1.4-.7 3.3 2.5 2.7V22h-2v-4.2l-2.3-2.3-.8 3.7-2.4 3.6-1.7-1.1 2.2-3.3 1.5-7.1-1.4.6v3h-2V10l4.3-1.8Z"/>',
    map: '<path d="m9 3-6 2v16l6-2 6 2 6-2V3l-6 2-6-2Zm1 2.4 4 1.3v12l-4-1.3v-12Zm-5 .9 3-1v12l-3 1v-12Zm11 .4 3-1v12l-3 1v-12Z"/>',
    help: '<path d="M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20Zm0 15.5a1.25 1.25 0 1 1 0-2.5 1.25 1.25 0 0 1 0 2.5Zm1.2-5v.8h-2.3v-1.2c0-1.4 1-2 1.7-2.4.6-.3 1-.6 1-1.2 0-.7-.6-1.2-1.6-1.2-.9 0-1.6.5-1.8 1.3l-2.1-.6C8.6 6.4 10.1 5.5 12 5.5c2.2 0 3.8 1.2 3.8 3.1 0 1.6-1.1 2.3-1.9 2.8-.5.3-.7.5-.7 1.1Z"/>',
    close: '<path d="m6.4 5 5.6 5.6L17.6 5 19 6.4 13.4 12l5.6 5.6-1.4 1.4-5.6-5.6L6.4 19 5 17.6l5.6-5.6L5 6.4 6.4 5Z"/>'
};
const icon = (name: string) => `<svg viewBox="0 0 24 24" aria-hidden="true" fill="currentColor">${ICONS[name]}</svg>`;

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, className = '', text?: string) => {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
};

const minutes = (metres: number) => {
    const m = Math.max(1, Math.round(metres / 1.2 / 60));
    return `约 ${m} 分钟`;
};

export const isTouch = () => matchMedia('(pointer: coarse)').matches;

export const createShell = (handlers: ShellHandlers) => {
    const root = document.getElementById('ui')!;
    root.innerHTML = `
        <div class="loading" id="loading">
            <div class="loading-card">
                <p class="eyebrow">MOONSHOT ACADEMY</p>
                <h1>MSA Space<span>探月校园 3D 导览</span></h1>
                <div class="bar"><i id="loading-fill"></i></div>
                <p class="loading-label" id="loading-label">正在准备校园…</p>
            </div>
        </div>
        <div class="welcome" id="welcome" hidden>
            <div class="welcome-card">
                <p class="eyebrow">MOONSHOT ACADEMY · FF-01</p>
                <h1>欢迎来到探月学院</h1>
                <p class="lead">在三维校园里自由走动，搜索任何一个空间，按照地面上的箭头走过去，或者跟随导览一站站参观。</p>
                <div class="welcome-actions">
                    <button class="primary" data-start="tour">${icon('tour')}<span>跟随导览<small>推荐首次参观</small></span></button>
                    <button data-start="walk">${icon('walk')}<span>自由漫游<small>从南入口出发</small></span></button>
                </div>
                <p class="controls" id="welcome-controls"></p>
                <p class="fineprint">三维场景依据校园图纸推断生成，尺寸与布置仅供参考，并非实测。</p>
            </div>
        </div>
        <header class="topbar">
            <div class="brand"><b>MSA Space</b><span>探月校园导览</span></div>
            <div class="place" id="place" aria-live="polite"><small>当前位置</small><b>南入口</b></div>
        </header>
        <button class="dock" id="dock" aria-label="打开全图"><canvas id="dock-map"></canvas><span>N</span></button>
        <div class="lock-hint" id="lock-hint" hidden>点击画面继续漫游 · Esc 打开菜单</div>
        <section class="route" id="route" hidden>
            <div class="route-info"><small id="route-label">前往</small><b id="route-name"></b><span id="route-meta"></span></div>
            <div class="route-actions">
                <button class="primary" id="route-auto">带我走</button>
                <button id="route-end" aria-label="结束导航">${icon('close')}</button>
            </div>
        </section>
        <nav class="toolbar" id="toolbar">
            <button data-action="search">${icon('search')}<span>搜索</span></button>
            <button data-action="tour">${icon('tour')}<span>导览</span></button>
            <button data-action="overview" id="overview-button">${icon('overview')}<span>俯视</span></button>
            <button data-action="map">${icon('map')}<span>全图</span></button>
            <button data-action="help">${icon('help')}<span>帮助</span></button>
        </nav>
        <aside class="panel" id="search-panel" hidden>
            <header><h2>你想去哪里？</h2><button class="icon" data-close>${icon('close')}</button></header>
            <label class="search-field">${icon('search')}<input id="search-input" type="search" placeholder="房间号、名称，如 S407、图书馆、卫生间" autocomplete="off" /></label>
            <div class="chips" id="chips"></div>
            <ol class="results" id="results"></ol>
        </aside>
        <aside class="panel" id="tour-panel" hidden>
            <header><h2>校园导览</h2><button class="icon" data-close>${icon('close')}</button></header>
            <div class="tour-now" id="tour-now"></div>
            <div class="tour-actions">
                <button id="tour-previous">上一站</button>
                <button class="primary" id="tour-next">下一站</button>
            </div>
            <label class="toggle"><input type="checkbox" id="tour-auto" /><span>自动带我走完全程</span></label>
            <ol class="stops" id="stops"></ol>
            <button class="text" id="tour-end">结束导览</button>
        </aside>
        <aside class="panel" id="help-panel" hidden>
            <header><h2>怎么操作</h2><button class="icon" data-close>${icon('close')}</button></header>
            <div class="help" id="help"></div>
        </aside>
        <div class="card" id="card" hidden></div>
        <div class="fullmap" id="fullmap" hidden>
            <canvas id="full-map"></canvas>
            <p>点击地图上的任意空间查看详情</p>
            <button class="icon close" data-close>${icon('close')}</button>
        </div>
        <div class="joystick" id="joystick" hidden><i></i></div>
        <div class="toast" id="toast" role="status"></div>
        <div class="error" id="error" hidden></div>`;

    const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
    const panels = ['search-panel', 'tour-panel', 'help-panel'].map((id) => $(id));
    const fullmap = $('fullmap');
    const card = $('card');
    let directory: Destination[] = [];
    let category = 'highlights';
    let toastTimer = 0;
    let tourView: TourView | null = null;

    const anyOpen = () => panels.some((panel) => !panel.hidden) || !fullmap.hidden || !card.hidden;
    const changed = () => handlers.panelChanged(anyOpen());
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
        changed();
        return !panel.hidden;
    };
    root.querySelectorAll<HTMLElement>('[data-close]').forEach((button) =>
        button.addEventListener('click', () => {
            closeAll();
        })
    );

    // Welcome.
    const touch = isTouch();
    $('welcome-controls').textContent = touch
        ? '左半屏拖动行走，右半屏拖动转头，双击右半屏跳跃。'
        : 'W A S D 行走 · 鼠标转头 · 空格跳跃 · Shift 快走 · Esc 打开菜单';
    root.querySelectorAll<HTMLButtonElement>('[data-start]').forEach((button) =>
        button.addEventListener('click', () => {
            $('welcome').hidden = true;
            handlers.start(button.dataset.start as 'walk' | 'tour');
        })
    );
    $('help').innerHTML = `
        <h3>${touch ? '触屏' : '键盘与鼠标'}</h3>
        <ul>${
            touch
                ? '<li>左半屏按住拖动：行走</li><li>右半屏拖动：转头看</li><li>右半屏双击：跳跃</li>'
                : '<li>W A S D 或方向键：行走，Shift 快走，空格跳跃</li><li>鼠标：转头看（点击画面锁定鼠标，Esc 释放）</li><li>F 搜索 · M 全图 · V 俯视 / 漫游</li>'
        }</ul>
        <h3>找路</h3>
        <ul><li>在「搜索」里选一个空间，地面会出现蓝色箭头，金色光柱是终点。</li><li>点「带我走」自动走过去，自己一动就会接管。</li><li>不想走也可以「瞬移」直接过去。</li></ul>
        <h3>俯视</h3>
        <ul><li>去掉屋顶从上面看整个校园：拖动旋转，滚轮或双指缩放，右键或双指平移，点一下空间查看详情。</li></ul>
        <p class="fineprint">三维场景依据校园图纸推断生成，房间尺寸、家具与布置仅供参考。部分设备与办公用房不对外展示。</p>`;

    // Toolbar.
    root.querySelectorAll<HTMLButtonElement>('[data-action]').forEach((button) =>
        button.addEventListener('click', () => {
            const action = button.dataset.action;
            if (action === 'search') {
                if (openPanel('search-panel')) setTimeout(() => $('search-input').focus(), 30);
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
        })
    );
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
        const code = item.code ? `<em>${item.code}</em>` : '';
        button.innerHTML = `<span class="result-name">${code}${item.name}</span><small>${item.kindLabel || item.english || ''}</small>`;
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
        if (!list.length) results.append(el('li', 'empty', '没有找到这个空间。试试房间号（如 S407）或名称。'));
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
        head.innerHTML = `<div><small>${item.kindLabel}</small><h3>${item.code ? `<em>${item.code}</em>` : ''}${item.name}</h3>${
            item.english ? `<p class="english">${item.english}</p>` : ''
        }</div>`;
        const close = el('button', 'icon');
        close.innerHTML = icon('close');
        close.addEventListener('click', () => {
            card.hidden = true;
            changed();
        });
        head.append(close);
        const blurb = el('p', 'blurb', here ? `你现在就在这里。${item.blurb}` : item.blurb);
        const actions = el('div', 'card-actions');
        const go = el('button', 'primary', '导航过去');
        go.addEventListener('click', () => {
            card.hidden = true;
            changed();
            handlers.navigate(item, false);
        });
        const auto = el('button', '', '带我走');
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

    // Desktop: clicking the scene resumes walking.
    $('lock-hint').addEventListener('click', () => handlers.resume());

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
            $('loading').classList.add('done');
            setTimeout(() => ($('loading').hidden = true), 500);
            $('welcome').hidden = false;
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
            if (openPanel('search-panel')) setTimeout(() => $('search-input').focus(), 30);
        },
        openTour() {
            closeAll();
            $('tour-panel').hidden = false;
            changed();
        },
        toggleFullMap() {
            const wasHidden = fullmap.hidden;
            closeAll();
            fullmap.hidden = !wasHidden;
            changed();
        },
        route(info: { name: string; code: string; remaining: number; auto: boolean; arrived: boolean } | null) {
            const bar = $('route');
            bar.hidden = !info;
            if (!info) return;
            $('route-label').textContent = info.arrived ? '已到达' : info.auto ? '正在带你前往' : '前往';
            $('route-name').textContent = `${info.code ? `${info.code} ` : ''}${info.name}`;
            $('route-meta').textContent = info.arrived
                ? ''
                : `${Math.round(info.remaining)} 米 · ${minutes(info.remaining)}`;
            const auto = $('route-auto');
            auto.textContent = info.auto ? '停下' : '带我走';
            auto.hidden = info.arrived;
        },
        mode(overview: boolean) {
            const button = $('overview-button');
            button.innerHTML = overview ? `${icon('walk')}<span>漫游</span>` : `${icon('overview')}<span>俯视</span>`;
            document.body.classList.toggle('overview', overview);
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
                    li.append(el('span', 'dot', String(index + 1)), el('span', '', item.name));
                    return li;
                })
            );
        }
    };
};

export type Shell = ReturnType<typeof createShell>;
