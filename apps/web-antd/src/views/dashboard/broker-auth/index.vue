<script setup lang="ts">
import type {
  BrokerAuthMode,
  BrokerConfigItem,
  SupportedConfigBroker,
} from './api';

import { computed, onMounted, reactive, ref } from 'vue';

import { Page } from '@vben/common-ui';

import {
  Alert,
  Button,
  Input,
  message,
  Popconfirm,
  Segmented,
  Spin,
  Tag,
} from 'ant-design-vue';

import { formatTime } from '#/utils/trade-format';

import {
  deleteBrokerConfig,
  importBrokerConfigFromEnv,
  listBrokerConfigs,
  saveBrokerConfig,
  testBrokerConfig,
} from './api';

const { Password: InputPassword, TextArea } = Input;

const loading = ref(false);
const configs = ref<BrokerConfigItem[]>([]);
const savingMap = reactive<Record<string, boolean>>({});
const testingMap = reactive<Record<string, boolean>>({});
const importingMap = reactive<Record<string, boolean>>({});

// 每个券商表单草稿（密钥字段默认留空，留空提交则保留已保存的加密值）
const formDrafts = reactive<
  Record<
    string,
    {
      authMode: BrokerAuthMode;
      values: Record<string, string>;
    }
  >
>({});

function syncDrafts(list: BrokerConfigItem[]) {
  for (const item of list) {
    const values: Record<string, string> = {};
    for (const f of item.fields) {
      values[f.key] = f.secret ? '' : (f.plainValue ?? '');
    }
    formDrafts[item.broker] = {
      authMode: item.authMode,
      values,
    };
  }
}

async function fetchConfigs() {
  loading.value = true;
  try {
    const list = await listBrokerConfigs();
    configs.value = list;
    syncDrafts(list);
  } finally {
    loading.value = false;
  }
}

async function handleSave(item: BrokerConfigItem) {
  const draft = formDrafts[item.broker];
  if (!draft) return;
  savingMap[item.broker] = true;
  try {
    const updated = await saveBrokerConfig(item.broker, {
      authMode: draft.authMode,
      values: draft.values,
    });
    message.success(`${item.name} 授权配置已加密保存到数据库并刷新内存缓存`);
    const idx = configs.value.findIndex((c) => c.broker === item.broker);
    if (idx !== -1 && updated) {
      configs.value[idx] = updated;
      syncDrafts([updated]);
    } else {
      await fetchConfigs();
    }
  } finally {
    savingMap[item.broker] = false;
  }
}

async function handleImportEnv(item: BrokerConfigItem) {
  importingMap[item.broker] = true;
  try {
    const updated = await importBrokerConfigFromEnv(item.broker);
    message.success(`${item.name} 环境变量凭证已加密迁移到数据库`);
    const idx = configs.value.findIndex((c) => c.broker === item.broker);
    if (idx !== -1 && updated) {
      configs.value[idx] = updated;
      syncDrafts([updated]);
    } else {
      await fetchConfigs();
    }
  } finally {
    importingMap[item.broker] = false;
  }
}

async function handleTest(item: BrokerConfigItem) {
  testingMap[item.broker] = true;
  try {
    const res = await testBrokerConfig(item.broker);
    if (res.ok) {
      message.success(`${item.name}：${res.message}`);
    } else {
      message.warning(`${item.name} 检测未通过：${res.message}`);
    }
    await fetchConfigs();
  } finally {
    testingMap[item.broker] = false;
  }
}

async function handleClearDb(broker: SupportedConfigBroker, name: string) {
  savingMap[broker] = true;
  try {
    await deleteBrokerConfig(broker);
    message.success(`已清除数据库中保存的 ${name} 加密凭证`);
    await fetchConfigs();
  } finally {
    savingMap[broker] = false;
  }
}

function statusTagMeta(status: BrokerConfigItem['integrationStatus']) {
  if (status === 'LIVE') {
    return { color: 'success', label: '实时 OpenAPI 已接入' };
  }
  if (status === 'ARCHIVE') {
    return { color: 'geekblue', label: '账单归档 / Gateway' };
  }
  return { color: 'purple', label: '预置扩展就绪' };
}

function sourceTagMeta(item: BrokerConfigItem) {
  if (item.storedInDb) {
    return { color: 'green', label: '已加密存库 (AES-256-GCM)' };
  }
  if (item.source === 'ENV') {
    return { color: 'blue', label: '读取本地环境变量' };
  }
  return { color: 'default', label: '尚未配置' };
}

function formatExpiryBadge(iso: null | string) {
  if (!iso) return null;
  const expMs = Date.parse(iso);
  if (Number.isNaN(expMs)) return null;
  const days = Math.floor((expMs - Date.now()) / 86_400_000);
  const dateStr = iso.slice(0, 10);
  if (days < 0) {
    return { color: 'error', text: `已过期 (${dateStr})` };
  }
  if (days <= 14) {
    return { color: 'warning', text: `即将过期 · 剩 ${days} 天 (${dateStr})` };
  }
  return { color: 'cyan', text: `有效 · 剩 ${days} 天 (至 ${dateStr})` };
}

const vaultStats = computed(() => {
  const total = configs.value.length;
  const configured = configs.value.filter((c) => c.configured).length;
  const inDb = configs.value.filter((c) => c.storedInDb).length;
  return { total, configured, inDb };
});

onMounted(() => {
  fetchConfigs();
});
</script>

<template>
  <Page content-class="!p-4">
    <!-- 顶部极简白底安全说明卡 -->
    <div
      class="mb-5 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900/90"
    >
      <div class="flex flex-wrap items-start justify-between gap-4">
        <div class="space-y-1.5">
          <div class="flex flex-wrap items-center gap-2">
            <span class="text-lg font-bold text-slate-900 dark:text-slate-100">
              券商授权与凭证中心
            </span>
            <Tag color="green" class="!m-0">AES-256-GCM 加密存库</Tag>
            <Tag color="blue" class="!m-0">服务端内存热缓存</Tag>
          </div>
          <p class="text-xs leading-relaxed text-slate-500 dark:text-slate-400">
            所有券商 Token、App Secret、RSA 私钥均加密写入本地 PostgreSQL
            数据库（<code>broker_config</code>
            表）并同步刷新服务端内存缓存，<strong>绝不写入代码文件</strong>。保存后即时生效，无需重启后端服务；更新单项密钥时，其余密钥框留空即可保留原值。
          </p>
        </div>

        <div class="flex flex-wrap items-center gap-3">
          <div
            class="rounded-xl border border-slate-100 bg-slate-50 px-3.5 py-2 text-center dark:border-slate-800 dark:bg-slate-800/70"
          >
            <div class="text-[11px] text-slate-400">支持券商</div>
            <div class="text-lg font-bold text-slate-900 dark:text-slate-100">
              {{ vaultStats.total }} 家
            </div>
          </div>
          <div
            class="rounded-xl border border-emerald-100 bg-emerald-50/60 px-3.5 py-2 text-center dark:border-emerald-500/20 dark:bg-emerald-500/10"
          >
            <div class="text-[11px] text-emerald-700 dark:text-emerald-300">
              已就绪
            </div>
            <div
              class="text-lg font-bold text-emerald-600 dark:text-emerald-400"
            >
              {{ vaultStats.configured }} 家
            </div>
          </div>
          <div
            class="rounded-xl border border-indigo-100 bg-indigo-50/60 px-3.5 py-2 text-center dark:border-indigo-500/20 dark:bg-indigo-500/10"
          >
            <div class="text-[11px] text-indigo-700 dark:text-indigo-300">
              已加密入库
            </div>
            <div class="text-lg font-bold text-indigo-600 dark:text-indigo-400">
              {{ vaultStats.inDb }} 家
            </div>
          </div>
          <Button :loading="loading" @click="fetchConfigs">刷新状态</Button>
        </div>
      </div>
    </div>

    <!-- 5 家券商独立授权配置卡片 -->
    <Spin :spinning="loading">
      <div class="grid grid-cols-1 gap-5 xl:grid-cols-2">
        <div
          v-for="item in configs"
          :key="item.broker"
          class="flex flex-col justify-between rounded-2xl border border-slate-200 bg-white p-5 shadow-sm transition hover:shadow-md dark:border-slate-800 dark:bg-slate-900/90"
        >
          <div>
            <!-- 卡片头部 -->
            <div
              class="flex flex-wrap items-start justify-between gap-2 border-b border-slate-100 pb-3.5 dark:border-slate-800"
            >
              <div>
                <div class="flex flex-wrap items-center gap-2">
                  <span
                    class="text-base font-bold text-slate-900 dark:text-slate-100"
                  >
                    {{ item.name }}
                  </span>
                  <Tag
                    :color="statusTagMeta(item.integrationStatus).color"
                    class="!m-0"
                  >
                    {{ statusTagMeta(item.integrationStatus).label }}
                  </Tag>
                  <Tag :color="sourceTagMeta(item).color" class="!m-0">
                    {{ sourceTagMeta(item).label }}
                  </Tag>
                </div>
                <div class="mt-1 text-xs text-slate-500 dark:text-slate-400">
                  {{ item.subtitle }}
                </div>
              </div>

              <Segmented
                v-if="
                  item.supportedAuthModes.length > 1 && formDrafts[item.broker]
                "
                v-model:value="formDrafts[item.broker]!.authMode"
                :options="item.supportedAuthModes"
                size="small"
              />
            </div>

            <!-- 长桥 JWT 过期提醒条 -->
            <div
              v-if="item.tokenExpiresAt || item.subTokenExpiresAt"
              class="mt-3 flex flex-wrap items-center gap-2 text-xs"
            >
              <Tag
                v-if="formatExpiryBadge(item.tokenExpiresAt)"
                :color="formatExpiryBadge(item.tokenExpiresAt)!.color"
                class="!m-0"
              >
                主账户 Token：{{ formatExpiryBadge(item.tokenExpiresAt)!.text }}
              </Tag>
              <Tag
                v-if="formatExpiryBadge(item.subTokenExpiresAt)"
                :color="formatExpiryBadge(item.subTokenExpiresAt)!.color"
                class="!m-0"
              >
                子账户 Token：{{
                  formatExpiryBadge(item.subTokenExpiresAt)!.text
                }}
              </Tag>
            </div>

            <!-- 说明提示 -->
            <div
              class="mt-3 rounded-xl bg-slate-50 px-3 py-2 text-xs leading-relaxed text-slate-500 dark:bg-slate-800/60 dark:text-slate-400"
            >
              {{ item.docsNote }}
            </div>

            <!-- 表单字段 -->
            <div v-if="formDrafts[item.broker]" class="mt-4 space-y-3">
              <div v-for="field in item.fields" :key="field.key">
                <div class="mb-1 flex items-center justify-between text-xs">
                  <span class="font-medium text-slate-700 dark:text-slate-200">
                    {{ field.label }}
                    <span v-if="field.required" class="text-rose-500">*</span>
                  </span>
                  <span
                    v-if="field.secret && field.hasValue"
                    class="rounded bg-emerald-50 px-1.5 py-0.5 text-[11px] text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300"
                  >
                    已配置：{{ field.maskedValue }}
                  </span>
                  <span
                    v-else-if="field.secret && !field.hasValue"
                    class="text-[11px] text-slate-400"
                  >
                    未配置
                  </span>
                </div>

                <TextArea
                  v-if="field.multiline"
                  v-model:value="formDrafts[item.broker]!.values[field.key]"
                  :auto-size="{ minRows: 2, maxRows: 4 }"
                  :placeholder="
                    field.secret && field.hasValue
                      ? `当前已加密保存（${field.maskedValue}），留空保留原值`
                      : field.placeholder
                  "
                  allow-clear
                />
                <InputPassword
                  v-else-if="field.secret"
                  v-model:value="formDrafts[item.broker]!.values[field.key]"
                  :placeholder="
                    field.hasValue
                      ? `当前已加密保存（${field.maskedValue}），留空保留原值`
                      : field.placeholder
                  "
                  autocomplete="new-password"
                  allow-clear
                />
                <Input
                  v-else
                  v-model:value="formDrafts[item.broker]!.values[field.key]"
                  :placeholder="field.placeholder"
                  allow-clear
                />
                <div
                  v-if="field.hint"
                  class="mt-0.5 text-[11px] text-slate-400"
                >
                  {{ field.hint }}
                </div>
              </div>
            </div>

            <!-- 最近一次连通测试结果 -->
            <Alert
              v-if="item.lastTestMessage"
              :message="item.lastTestMessage"
              :type="item.lastTestOk ? 'success' : 'warning'"
              class="!mt-3 !rounded-xl !text-xs"
              show-icon
            >
              <template #description>
                <span
                  v-if="item.lastTestedAt"
                  class="text-[11px] text-slate-400"
                >
                  检测时间：{{ formatTime(item.lastTestedAt) }}
                </span>
              </template>
            </Alert>
          </div>

          <!-- 底部操作栏 -->
          <div
            class="mt-5 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-3.5 dark:border-slate-800"
          >
            <div class="text-[11px] text-slate-400">
              <template v-if="item.updatedAt">
                最近入库：{{ formatTime(item.updatedAt) }}
              </template>
              <template v-else-if="item.source === 'ENV'">
                当前读取环境变量，可一键加密迁入数据库
              </template>
              <template v-else>尚未加密保存到数据库</template>
            </div>

            <div class="flex flex-wrap items-center gap-2">
              <Button
                v-if="item.source === 'ENV' && !item.storedInDb"
                :loading="importingMap[item.broker]"
                size="small"
                @click="handleImportEnv(item)"
              >
                从环境迁移入库
              </Button>

              <Popconfirm
                v-if="item.storedInDb"
                cancel-text="取消"
                ok-text="确认清除"
                title="确定清除数据库中加密保存的凭证吗？（不影响已同步的历史订单数据）"
                @confirm="handleClearDb(item.broker, item.name)"
              >
                <Button danger size="small">清除库中凭证</Button>
              </Popconfirm>

              <Button
                :loading="testingMap[item.broker]"
                size="small"
                @click="handleTest(item)"
              >
                测试连接
              </Button>

              <Button
                :loading="savingMap[item.broker]"
                size="small"
                type="primary"
                @click="handleSave(item)"
              >
                保存加密配置
              </Button>
            </div>
          </div>
        </div>
      </div>
    </Spin>
  </Page>
</template>
