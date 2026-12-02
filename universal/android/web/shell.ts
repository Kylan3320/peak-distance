import { icon } from './icons';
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
  <dialog id="settings" aria-labelledby="settings-title"><div class="sheet-grip"></div>
    <div class="dialog-heading"><h2 id="settings-title">设置</h2>${btn('settings-close', 'close', '关闭设置')}</div>
    <div class="settings-body">
      <section class="settings-group" aria-labelledby="firefox-title">
        <h3 id="firefox-title">Firefox 扩展</h3>
        <div class="settings-list"><details class="firefox-setting" name="settings-disclosure">
          <summary class="settings-row"><span>连接与配对</span><span id="receiver-status" role="status"></span>${icon('chevron')}</summary>
          <div class="settings-detail">
            <p id="pair-guide" role="status">在安卓 Firefox 打开 Peak Distance 扩展，将配对码粘贴到扩展的配对框中。</p>
            <div class="vault-actions"><button type="button" data-receiver="copy">复制配对码</button><button type="button" data-receiver="open">去 Firefox 学习</button></div>
            <div class="vault-actions"><button type="button" id="toggle-receiver" data-receiver="stop">停止接收</button><button type="button" data-receiver="revoke">撤销配对</button></div>
          </div>
        </details></div>
      </section>
      <section class="settings-group" aria-labelledby="preferences-title">
        <h3 id="preferences-title">观看偏好</h3>
        <div class="settings-list">
          <button type="button" role="switch" aria-checked="false" class="settings-row" data-act="translation">显示译文<i class="switch" aria-hidden="true"></i></button>
          <button type="button" role="switch" aria-checked="false" class="settings-row" data-act="auto">逐句暂停<i class="switch" aria-hidden="true"></i></button>
          <button type="button" role="switch" aria-checked="true" class="settings-row" data-act="marking">标记已收藏词语<i class="switch" aria-hidden="true"></i></button>
          <label class="settings-row"><span>默认理解语言</span><select id="target-language"></select></label>
          <div class="settings-row"><span id="appearance-title">外观</span><div class="theme-options" role="group" aria-labelledby="appearance-title">
            <button type="button" data-appearance="simple">简约</button><button type="button" data-appearance="classic">经典</button>
          </div></div>
        </div>
      </section>
      <section class="settings-group" aria-labelledby="services-title">
        <h3 id="services-title">服务与数据</h3>
        <div class="settings-list">
          <details name="settings-disclosure">
            <summary class="settings-row" data-film="service"><span>AI 服务</span><span class="service-state"></span>${icon('chevron')}</summary>
            <div class="settings-detail" id="settings-connection"></div>
          </details>
          <details name="settings-disclosure" class="vault-setting">
            <summary class="settings-row"><span>学习库</span>${icon('chevron')}</summary>
            <div class="settings-detail"><div class="vault-actions"><button type="button" data-vault="export">${icon('export')}导出整库</button><button type="button" data-vault="restore">${icon('restore')}从文件夹恢复</button></div>
              <p class="vault-status" role="status" hidden></p></div>
          </details>
        </div>
      </section>
    </div></dialog>
<div id="notice" role="status" aria-live="polite"></div>`;
