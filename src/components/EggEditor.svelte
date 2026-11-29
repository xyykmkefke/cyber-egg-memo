<script lang="ts">
  import { onMount } from 'svelte';
  import { saveOffer } from '../lib/store';
  import { focusTrap } from '../lib/modal';
  import {
    listTemplates,
    offerFromTemplate,
    saveTemplate,
    type OfferTemplate
  } from '../lib/templates';
  import { canonicalProvider } from '../lib/providers';
import { windowIssue } from '../lib/dates';
  import {
    ACCESS_CHANNELS,
    ACQUISITION_LABELS,
    API_COMPATS,
    ASSET_TYPES,
    CADENCES,
    CREDENTIALS,
    ELIGIBILITIES,
    OFFER_STATUSES,
    RESET_CYCLES,
    UNITS,
    label
  } from '../lib/labels';
  import type {
    AccessChannel,
    AcquisitionMode,
    ApiCompat,
    Cadence,
    Eligibility,
    Grant,
    Offer,
    ResetCycle
  } from '../lib/types';

  export let offer: Offer;
  export let onClose: () => void;
  export let onSaved: () => void;

  function normalize(input: Offer): Offer {
    const draft = structuredClone(input);
    draft.eligibility = draft.eligibility ?? ['general'];
    draft.tags = draft.tags ?? [];
    draft.claimWindow = draft.claimWindow ?? {};
    draft.availability = draft.availability ?? {};
    draft.access = draft.access ?? { channels: [] };
    draft.access.channels = draft.access.channels ?? [];
    draft.access.credential = draft.access.credential ?? 'none';
    draft.access.apiCompat = draft.access.apiCompat ?? 'none';
    draft.quantity = draft.quantity ?? { total: 0, used: 0 };
    draft.grants = (draft.grants.length > 0
      ? draft.grants
      : [{ unit: 'usd' as const, amount: 0, scope: 'total' as const }]
    ).map((g) => ({ ...g, reset: g.reset ?? { cycle: 'none' as const } }));
    return draft;
  }

  let draft = normalize(offer);
  let claimWindow = draft.claimWindow ?? {};
  let availability = draft.availability ?? {};
  const modes: AcquisitionMode[] = ['none', 'auto', 'manual', 'code', 'apply', 'recharge', 'invite'];
  let quantity = draft.quantity ?? { total: 0, used: 0 };
  let cost = draft.acquisition.cost ?? { amount: 0, unit: 'cny' as const };
  let tagText = draft.tags.join(', ');
  let error = '';
  let saving = false;
  let templates: OfferTemplate[] = [];
  let templateId = '';
  let templateMsg = '';

  const isNew = !offer.id;

  onMount(() => {
    void (async () => {
      templates = await listTemplates();
    })();
  });

  function applyTemplate(id: string): void {
    const template = templates.find((item) => item.id === id);
    if (!template) return;
    draft = normalize(offerFromTemplate(template));
    claimWindow = draft.claimWindow ?? {};
    availability = draft.availability ?? {};
    quantity = draft.quantity ?? { total: 0, used: 0 };
    cost = draft.acquisition.cost ?? { amount: 0, unit: 'cny' };
    tagText = draft.tags.join(', ');
    error = '';
    templateMsg = `已套用模板「${template.name}」，保存时会生成新记录`;
  }

  /** 把分散绑定的表单状态收回 draft，再存为模板。 */
  async function storeTemplate(): Promise<void> {
    if (!draft.title.trim()) {
      error = '先填写标题，再存为模板';
      return;
    }
    draft.tags = tagText
      .split(/[,，]/)
      .map((s) => s.trim())
      .filter(Boolean);
    draft.quantity = quantity.total > 0 ? quantity : undefined;
    draft.claimWindow = claimWindow;
    draft.availability = availability;
    if (draft.acquisition.mode === 'recharge') draft.acquisition.cost = cost;

    const name = window.prompt('模板名称', draft.title);
    if (!name?.trim()) return;
    const saved = await saveTemplate(name, draft);
    templates = await listTemplates();
    templateId = saved.id;
    templateMsg = `已存为模板「${saved.name}」，下次新增时可直接套用`;
  }

  function toggleEligibility(value: Eligibility): void {
    draft.eligibility = draft.eligibility.includes(value)
      ? draft.eligibility.filter((v) => v !== value)
      : [...draft.eligibility, value];
  }

  function toggleChannel(value: AccessChannel): void {
    draft.access.channels = draft.access.channels.includes(value)
      ? draft.access.channels.filter((v) => v !== value)
      : [...draft.access.channels, value];
  }

  function onModeChange(mode: AcquisitionMode): void {
    draft.acquisition.mode = mode;
    if (mode === 'manual' && !draft.acquisition.cadence) draft.acquisition.cadence = 'once';
    if (mode === 'recharge' && !draft.acquisition.cost) draft.acquisition.cost = { amount: 0, unit: 'cny' };
    if (mode === 'none') draft.status = 'available';
  }

  function addGrant(): void {
    draft.grants = [...draft.grants, { unit: 'usd', amount: 0, scope: 'total', reset: { cycle: 'none' } }];
  }

  function removeGrant(index: number): void {
    draft.grants = draft.grants.filter((_, i) => i !== index);
  }

  function setReset(index: number, cycle: ResetCycle): void {
    draft.grants = draft.grants.map((g, i) =>
      i === index ? { ...g, reset: { cycle, anchor: g.reset?.anchor } } : g
    );
  }

  async function submit(): Promise<void> {
    error = '';
    // 先归一化再校验：中文/纯符号输入归一后是空串，必须拦下，否则会存成空平台，
    // 让去重键退化成「|标题|截止日」而把不同平台误判为重复。
    draft.provider = canonicalProvider(draft.provider);
    if (!draft.provider) {
      error = '平台需英文 slug（中文名请填「平台显示名」）';
      return;
    }
    if (!draft.title.trim()) {
      error = '平台与标题必填';
      return;
    }
    if (draft.acquisition.mode === 'manual' && !draft.acquisition.cadence) {
      draft.acquisition.cadence = 'once';
    }
    if (draft.acquisition.mode === 'code' && !draft.acquisition.code?.trim()) {
      error = '兑换码模式需要填写券码';
      return;
    }
    if (draft.acquisition.mode === 'recharge' && cost.amount <= 0) {
      error = '充值模式需要填写成本';
      return;
    }
    for (const g of draft.grants) {
      if (!g.unlimited && (g.amount === undefined || Number.isNaN(g.amount))) {
        error = '额度需要填写数量，或勾选「无限」';
        return;
      }
    }
    if (draft.access.channels.includes('api') && draft.access.credential === 'account') {
      draft.access.credential = 'api_key';
    }

    draft.tags = tagText
      .split(/[,，]/)
      .map((s) => s.trim())
      .filter(Boolean);
    draft.quantity = quantity.total > 0 ? quantity : undefined;
    draft.claimWindow = claimWindow;
    draft.availability = availability;
    if (draft.acquisition.mode === 'recharge') draft.acquisition.cost = cost;
    if (draft.acquisition.mode === 'none') draft.status = 'available';
    // 改回未领时必须清掉领取痕迹，否则月度「领取」统计与按领取日推算的有效期仍按已领算。
    if (draft.status === 'unclaimed') {
      draft.claimedAt = undefined;
      draft.acquisition.lastClaimedPeriod = undefined;
    }
    const windowError =
      windowIssue(claimWindow?.start, claimWindow?.end) ??
      windowIssue(availability?.start, availability?.end);
    if (windowError) {
      error = windowError;
      return;
    }

    saving = true;
    try {
      await saveOffer(draft);
      onSaved();
    } catch (e) {
      error = e instanceof Error ? e.message : String(e);
    } finally {
      saving = false;
    }
  }
</script>

<div class="modal-backdrop" role="presentation" on:click|self={onClose}>
  <div
    class="modal"
    role="dialog"
    aria-modal="true"
    tabindex="-1"
    use:focusTrap={{ onEscape: onClose }}
  >
    <div class="modal-header">
      <h2>{isNew ? '新增记录' : '编辑记录'}</h2>
      <button class="btn ghost" on:click={onClose}>关闭</button>
    </div>

    <details class="section" open>
      <summary>基本信息</summary>
      {#if isNew && templates.length > 0}
        <label class="field">
          <span>从模板填充（仅本机）</span>
          <select
            value={templateId}
            on:change={(e) => {
              templateId = (e.currentTarget as HTMLSelectElement).value;
              applyTemplate(templateId);
            }}
          >
            <option value="">不使用模板</option>
            {#each templates as template (template.id)}
              <option value={template.id}>{template.name}</option>
            {/each}
          </select>
        </label>
      {/if}
      <div class="grid-2">
        <label class="field">
          <span>平台（slug）*</span>
          <input bind:value={draft.provider} placeholder="wiro" />
        </label>
        <label class="field">
          <span>平台展示名</span>
          <input bind:value={draft.providerLabel} placeholder="Wiro" />
        </label>
      </div>
      <label class="field">
        <span>标题 *</span>
        <input bind:value={draft.title} placeholder="学生 $200 额度" />
      </label>
      <div class="grid-2">
        <label class="field">
          <span>类型</span>
          <select bind:value={draft.assetType}>
            {#each ASSET_TYPES as value}
              <option value={value}>{label(value)}</option>
            {/each}
          </select>
        </label>
        <label class="field">
          <span>状态</span>
          <select bind:value={draft.status}>
            {#each OFFER_STATUSES as value}
              <option value={value}>{label(value)}</option>
            {/each}
          </select>
        </label>
      </div>
      <label class="field">
        <span>优先级</span>
        <select bind:value={draft.priority}>
          <option value={0}>普通</option>
          <option value={1}>关注</option>
          <option value={2}>重要</option>
        </select>
      </label>
    </details>

    <details class="section">
      <summary>资格</summary>
      <div class="checks">
        {#each ELIGIBILITIES as value}
          <label>
            <input
              type="checkbox"
              checked={draft.eligibility.includes(value)}
              on:change={() => toggleEligibility(value)}
            />
            {label(value)}
          </label>
        {/each}
      </div>
    </details>

    <details class="section" open>
      <summary>获取方式与时限</summary>
      <label class="field">
        <span>怎么拿</span>
        <select
          value={draft.acquisition.mode}
          on:change={(e) => onModeChange((e.currentTarget as HTMLSelectElement).value as AcquisitionMode)}
        >
          {#each modes as mode}
            <option value={mode}>{ACQUISITION_LABELS[mode]}</option>
          {/each}
        </select>
      </label>

      {#if draft.acquisition.mode === 'manual'}
        <label class="field">
          <span>领取节奏</span>
          <select bind:value={draft.acquisition.cadence}>
            {#each CADENCES as c}
              <option value={c}>{label(c)}</option>
            {/each}
          </select>
        </label>
      {/if}

      {#if draft.acquisition.mode === 'code'}
        <label class="field">
          <span>券码 / 兑换码</span>
          <input bind:value={draft.acquisition.code} placeholder="默认打码，导出 CSV 不包含" />
        </label>
      {/if}

      {#if draft.acquisition.mode === 'recharge'}
        <div class="grid-2">
          <label class="field">
            <span>获取成本</span>
            <input type="number" min="0" step="0.01" bind:value={cost.amount} />
          </label>
          <label class="field">
            <span>成本币种</span>
            <select bind:value={cost.unit}>
              <option value="cny">CNY</option>
              <option value="usd">USD</option>
            </select>
          </label>
        </div>
      {/if}

      <div class="grid-2">
        <label class="field">
          <span>领取开始</span>
          <input type="date" bind:value={claimWindow.start} />
        </label>
        <label class="field">
          <span>领取截止</span>
          <input type="date" bind:value={claimWindow.end} />
        </label>
      </div>

      {#if draft.acquisition.mode === 'none'}
        <div class="grid-2">
          <label class="field">
            <span>免费开始</span>
            <input type="date" bind:value={availability.start} />
          </label>
          <label class="field">
            <span>免费结束</span>
            <input type="date" bind:value={availability.end} />
          </label>
        </div>
      {/if}

      <div class="grid-2">
        <label class="field">
          <span>使用截止</span>
          <input type="date" bind:value={draft.usageDeadline} />
        </label>
        <label class="field">
          <span>领取日期</span>
          <input type="date" bind:value={draft.claimedAt} />
        </label>
      </div>
      <label class="field">
        <span>核实时点</span>
        <input type="date" bind:value={draft.verifiedAt} />
      </label>
    </details>

    <details class="section" open>
      <summary>额度（可多条）</summary>
      {#each draft.grants as grant, index}
        <div class="grant">
          <div class="grid-2">
            <label class="field">
              <span>单位</span>
              <select bind:value={grant.unit}>
                {#each UNITS as u}
                  <option value={u}>{label(u)}</option>
                {/each}
              </select>
            </label>
            <label class="field">
              <span>数量</span>
              <input type="number" step="any" bind:value={grant.amount} disabled={grant.unlimited} />
            </label>
          </div>
          <div class="checks">
            <label>
              <input type="checkbox" bind:checked={grant.unlimited} />
              无限（限速）
            </label>
            <label>
              作用域
              <select bind:value={grant.scope}>
                <option value="total">总额</option>
                <option value="per_cycle">每周期</option>
              </select>
            </label>
            <label>
              重置
              <select
                value={grant.reset?.cycle ?? 'none'}
                on:change={(e) => setReset(index, (e.currentTarget as HTMLSelectElement).value as ResetCycle)}
              >
                {#each RESET_CYCLES as c}
                  <option value={c}>{label(c)}</option>
                {/each}
              </select>
            </label>
          </div>
          <div class="grid-2">
            <label class="field">
              <span>到期日</span>
              <input type="date" bind:value={grant.validUntil} />
            </label>
            <label class="field">
              <span>领取后有效天数</span>
              <input type="number" min="0" bind:value={grant.validDays} />
            </label>
          </div>
          <div class="grid-2">
            <label class="field">
              <span>剩余量（手动）</span>
              <input type="number" step="any" bind:value={grant.remaining} />
            </label>
            <label class="field">
              <span>生效日</span>
              <input type="date" bind:value={grant.validFrom} />
            </label>
          </div>
          {#if draft.grants.length > 1}
            <button class="btn danger" on:click={() => removeGrant(index)}>移除这条额度</button>
          {/if}
        </div>
      {/each}
      <button class="btn" on:click={addGrant}>+ 添加额度</button>

      <div class="grid-2">
        <label class="field">
          <span>张数 / 次数</span>
          <input type="number" min="0" bind:value={quantity.total} />
        </label>
        <label class="field">
          <span>已用</span>
          <input type="number" min="0" bind:value={quantity.used} />
        </label>
      </div>
    </details>

    <details class="section">
      <summary>接入方式</summary>
      <div class="checks">
        {#each ACCESS_CHANNELS as channel}
          <label>
            <input
              type="checkbox"
              checked={draft.access.channels.includes(channel)}
              on:change={() => toggleChannel(channel)}
            />
            {label(channel)}
          </label>
        {/each}
      </div>
      <div class="grid-2">
        <label class="field">
          <span>API 兼容</span>
          <select bind:value={draft.access.apiCompat}>
            {#each API_COMPATS as compat}
              <option value={compat}>{label(compat)}</option>
            {/each}
          </select>
        </label>
        <label class="field">
          <span>凭证类型</span>
          <select bind:value={draft.access.credential}>
            {#each CREDENTIALS as credential}
              <option value={credential}>{label(credential)}</option>
            {/each}
          </select>
        </label>
      </div>
      <label class="field">
        <span>Base URL（不存密钥）</span>
        <input bind:value={draft.access.baseUrl} placeholder="https://api.example.com/v1" />
      </label>
    </details>

    <details class="section">
      <summary>备注与链接</summary>
      <label class="field">
        <span>标签（逗号分隔）</span>
        <input bind:value={tagText} placeholder="限时, 学生, 官方" />
      </label>
      <label class="field">
        <span>备注</span>
        <textarea bind:value={draft.notes}></textarea>
      </label>
      <label class="field">
        <span>领取链接</span>
        <input bind:value={draft.claimUrl} placeholder="https://" />
      </label>
      <label class="field">
        <span>来源链接</span>
        <input bind:value={draft.sourceUrl} placeholder="https://" />
      </label>
    </details>

    {#if error}
      <p class="error">{error}</p>
    {/if}
    {#if templateMsg}
      <p class="hint">{templateMsg}</p>
    {/if}

    <div class="modal-footer">
      <button class="btn" on:click={() => void storeTemplate()}>存为模板</button>
      <button class="btn" on:click={onClose}>取消</button>
      <button class="btn primary" on:click={submit} disabled={saving}>{saving ? '保存中…' : '保存'}</button>
    </div>
  </div>
</div>
