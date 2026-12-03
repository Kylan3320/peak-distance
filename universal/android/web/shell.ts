import { icon } from './icons';
import { permissionNames } from './agent-settings';
import { uiIcon } from '@/shared/uiControls';
const btn = (action: string, glyph: string, label: string) =>
  `<button type="button" class="icon-btn" data-act="${action}" aria-label="${label}" title="${label}">${icon(glyph)}</button>`;
export const shell = `
<section id="book-page" class="app-page" aria-label="生词本" hidden></section>
<section id="chat-page" class="app-page" aria-label="对话" hidden></section>
  <nav class="app-nav" aria-label="主导航">
    <button data-page="book" aria-current="page">${icon('book')}<span>生词本</span></button>
    <button data-page="chat">${icon('chat')}<span>对话</span></button>
    <button data-page="firefox">${icon('compass')}<span>去 Firefox 学习</span></button>
  </nav>
  <dialog id="settings" class="mobile-settings" aria-labelledby="settings-title">
    <div class="dialog-heading">${btn('settings-close', 'back', '返回学习库')}<h2 id="settings-title">设置</h2></div>
    <div class="settings-body">
      <section class="settings-group" aria-labelledby="preferences-title">
        <h3 class="settings-group-title" id="preferences-title">学习偏好</h3>
        <div class="settings-list settings-card">
          <details class="languageSetting" name="settings-disclosure">
            <summary class="settings-row"><span>释义和译文的默认语言</span><span class="languageValue"></span>${icon('chevron')}</summary>
            <div class="languageBody">
              <p>收藏内容没有指定目标语言时使用。</p>
              <label class="languageSearch">${icon('search')}<input type="search" aria-label="搜索语言" placeholder="搜索语言" autocomplete="off"></label>
              <div class="languageList" role="group" aria-label="选择语言"></div>
            </div>
          </details>
          <div class="settings-row"><span id="appearance-title">外观</span><div class="theme-options" role="group" aria-labelledby="appearance-title">
            <button type="button" data-appearance="simple">简约</button><button type="button" data-appearance="classic">经典</button>
          </div></div>
        </div>
      </section>
      <section class="settings-group pairing-settings" aria-labelledby="firefox-title">
        <h3 class="settings-group-title" id="firefox-title">Firefox 扩展</h3>
        <div class="settings-list settings-card"><details class="firefox-setting" name="settings-disclosure">
          <summary class="settings-row"><span>连接与配对</span><span id="receiver-status" role="status"><span class="visually-hidden"></span></span>${icon('chevron')}</summary>
          <div class="settings-detail pair-panel">
            <div id="pair-daily" hidden>
              <button type="button" class="settings-row switch-row" id="toggle-receiver" data-receiver="toggle" role="switch" aria-checked="false">接收收藏<span class="settings-switch" aria-hidden="true"></span></button>
              <button type="button" class="settings-row" data-receiver="manage" aria-label="管理配对" aria-describedby="pair-hint"><span>管理配对<small id="pair-hint" hidden></small></span>${icon('chevron')}</button>
            </div>
            <div id="pair-setup">
              <button type="button" data-receiver="back" hidden>${icon('back')}返回连接设置</button>
              <p id="pair-guide">将配对码粘贴到 Firefox 的 Peak Distance 扩展。</p>
              <div class="pair-actions"><button type="button" data-receiver="copy" aria-label="复制配对码" title="复制配对码">${uiIcon('copy')}<span>复制配对码</span></button>
                <button type="button" data-receiver="open" hidden>打开 Firefox 完成配对${uiIcon('external')}</button>
                <button type="button" class="danger" data-receiver="revoke" aria-label="撤销配对" title="撤销配对" hidden>${icon('unlink')}</button>
                <button type="button" data-receiver="cancel" hidden>取消</button></div>
            </div>
            <p id="pair-feedback" role="status"></p>
          </div>
        </details></div>
      </section>
      <section class="settings-group service-settings" aria-labelledby="services-title">
        <h3 class="settings-group-title" id="services-title">服务与数据</h3>
        <div id="preference-retry" hidden><p role="alert"></p><button type="button">重试应用偏好</button></div>
        <div class="settings-list settings-card">
          <details name="settings-disclosure">
            <summary class="settings-row" data-film="service">${uiIcon('key')}<span>AI 服务</span><span class="service-state"></span>${icon('chevron')}</summary>
            <div class="settings-detail inset-detail"><div id="settings-connection"></div></div>
          </details>
          <details name="settings-disclosure" class="access-setting">
            <summary class="settings-row">${icon('shield')}<span>AI 访问权限</span>${icon('chevron')}</summary>
            <div class="settings-detail inset-detail">
              ${Object.entries(permissionNames).map(([id,label]) =>
                `<label class="access-choice"><span>${label}</span><input type="checkbox" name="${id}" role="switch" class="settings-switch"></label>`).join('')}
              <div class="access-review" hidden><p>请确认允许 AI 在这台设备上使用哪些内容。</p><button type="button">确认此设备的权限</button></div>
            </div>
          </details>
          <details name="settings-disclosure" class="backup-setting">
            <summary class="settings-row">${icon('box')}<span>数据与备份</span>${icon('chevron')}</summary>
            <div class="settings-detail inset-detail">
              ${([['learning','学习数据','词句、笔记与学习进度'],['usage','使用数据','对话、附件与偏好']] as const).map(([kind,label,description]) =>
                `<div class="vault-setting" data-kind="${kind}"><div class="backup-row"><div><strong>${label}</strong><p>${description}</p></div>
                  <div class="backup-actions">${(['export','restore'] as const).map(action => {
                    const name = (action === 'export' ? '导出' : '恢复') + label;
                    return `<button type="button" data-vault="${action}" aria-label="${name}" title="${name}">${icon(action)}</button>`;
                  }).join('')}</div></div><p class="vault-status" role="status" hidden></p></div>`).join('')}
            </div>
          </details>
        </div>
      </section>
    </div></dialog>
<div id="notice" role="status" aria-live="polite"></div>`;
