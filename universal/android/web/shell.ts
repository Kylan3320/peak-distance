import { icon } from './icons';
const btn = (action: string, glyph: string, label: string) =>
  `<button type="button" class="icon-btn" data-act="${action}" aria-label="${label}" title="${label}">${icon(glyph)}</button>`;
export const shell = `
<section id="content-page" class="page" aria-label="看视频">
  <div id="browse-bar" hidden><button type="button" id="exit-browse">${icon('back')}返回学习页</button></div>
  <section id="cinema-home" aria-label="选片"><header id="film-head" class="film-bar film-tools"></header><div id="film-results"></div></section>
  <section id="watch" aria-label="观看视频" hidden></section>
</section>
<section id="book-page" class="app-page" aria-label="生词本" hidden></section>
<section id="chat-page" class="app-page" aria-label="对话" hidden></section>
  <nav class="app-nav" aria-label="主导航">
    <button data-page="content" aria-current="page">${icon('home')}<span>看视频</span></button>
    <button data-page="book">${icon('book')}<span>生词本</span></button>
    <button data-page="chat">${icon('chat')}<span>对话</span></button>
  </nav>
  <dialog id="settings" aria-labelledby="settings-title"><div class="sheet-grip"></div>
    <div class="dialog-heading"><h2 id="settings-title">设置</h2>${btn('settings-close', 'close', '关闭设置')}</div>
    <div class="settings-body">
      <section class="settings-group" aria-labelledby="preferences-title">
        <h3 id="preferences-title">观看偏好</h3>
        <div class="settings-list">
          <button type="button" role="switch" aria-checked="false" class="settings-row" data-act="translation">显示译文<i class="switch" aria-hidden="true"></i></button>
          <button type="button" role="switch" aria-checked="false" class="settings-row" data-act="auto">逐句暂停<i class="switch" aria-hidden="true"></i></button>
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
