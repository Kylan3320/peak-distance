import { uiIcon } from '@/shared/uiControls';
import type { AiProtocol } from '@/shared/aiConfig';
import { esc, icon } from './icons';
import './service-settings.css';

interface ServiceRow {
  id: string;
  label: string;
  connected: boolean;
  active: boolean;
}

export function serviceList(services: ServiceRow[], adding: boolean) {
  const choices = services.filter(service => !service.connected);
  const rows = adding ? choices : services.filter(service => service.connected)
    .sort((a, b) => Number(b.active) - Number(a.active));
  const heading = adding ? `<header><button type="button" data-return aria-label="返回已连接服务">${icon('back')}</button><strong>添加服务</strong></header>` : '';
  const add = !adding && choices.length ? `<button type="button" class="service-add" data-add>${uiIcon('add')}添加服务</button>` : '';
  return `<div class="service-list">${heading}${rows.map(service =>
    `<button type="button" class="service-item" data-edit="${esc(service.id)}"><span>${esc(service.label)}</span>${service.active ? '<small>默认</small>' : ''}${uiIcon('next')}</button>`,
  ).join('')}${add}</div>`;
}

interface ServiceEditor {
  label: string;
  model: string;
  endpoint: string;
  custom: boolean;
  configured: boolean;
  needsKey: boolean;
  canSetDefault: boolean;
  protocol?: AiProtocol;
}

export function serviceForm(options: ServiceEditor) {
  const {custom, configured, needsKey, protocol} = options;
  const endpoint = `<label>服务地址<input type="url" name="endpoint" required value="${esc(options.endpoint)}" placeholder="https://…" autocomplete="off" autocapitalize="none" spellcheck="false"></label>`;
  const advanced = protocol ? `<details class="service-advanced"><summary>连接选项${icon('chevron')}</summary>
    ${custom ? '' : endpoint}
    <label>接口格式<select name="protocol">${(['openai','anthropic','gemini'] as const).map((id, index) =>
      `<option value="${id}" ${protocol === id ? 'selected' : ''}>${['OpenAI 兼容','Anthropic Messages','Gemini'][index]}</option>`).join('')}</select></label>
    ${configured ? '<button type="button" data-clear>清除已保存的密钥</button><div class="service-clear-confirm" hidden>清除当前服务的密钥？<button type="button" data-keep>取消</button><button type="button" data-remove>确认清除</button></div>' : ''}
    </details>` : '';
  return `<form class="agent-connection" autocomplete="off">
    <header><button type="button" data-return aria-label="返回服务列表">${icon('back')}</button><strong>${esc(options.label)}</strong></header>
    ${custom ? endpoint : ''}
    <label>API Key<input name="key" type="password" autocomplete="new-password" spellcheck="false" autocapitalize="none" maxlength="4096" placeholder="${needsKey ? '输入新密钥' : configured ? '已配置' : '输入密钥'}" ${configured && !needsKey ? '' : 'required'}></label>
    <label>模型<input name="model" value="${esc(options.model)}" autocomplete="off" autocapitalize="none" spellcheck="false" maxlength="200" required></label>
    ${advanced}<p role="alert" hidden></p>
    <div class="service-form-actions"><button class="agent-save" type="submit">保存</button>${options.canSetDefault ? '<button type="submit" data-default>设为默认</button>' : ''}</div>
  </form>`;
}
