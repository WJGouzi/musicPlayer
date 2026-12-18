<script setup lang="ts">
import { computed } from 'vue';
import { Icon } from '@iconify/vue';
import iconSparkles from '@iconify/icons-tabler/sparkles';
import iconBolt from '@iconify/icons-tabler/bolt';
import iconShieldCheck from '@iconify/icons-tabler/shield-check';
import iconAdjustments from '@iconify/icons-tabler/adjustments';
import { useI18n } from '@/i18n';
import { parseStructuredChangelog, type ChangelogCategory } from '@/utils/changelogParser';

const props = defineProps<{
  markdown: string;
  compact?: boolean;
}>();

const { t } = useI18n();

const structured = computed(() => parseStructuredChangelog(props.markdown));

function categoryMeta(cat: ChangelogCategory) {
  switch (cat) {
    case 'new':
      return {
        label: t('changelog.catNew'),
        badgeClass: 'cl-badge-new',
        dotClass: 'cl-dot-new',
        icon: iconSparkles,
      };
    case 'fix':
      return {
        label: t('changelog.catFix'),
        badgeClass: 'cl-badge-fix',
        dotClass: 'cl-dot-fix',
        icon: iconShieldCheck,
      };
    case 'remove':
      return {
        label: t('changelog.catRemove'),
        badgeClass: 'cl-badge-remove',
        dotClass: 'cl-dot-remove',
        icon: iconAdjustments,
      };
    case 'improve':
    default:
      return {
        label: t('changelog.catImprove'),
        badgeClass: 'cl-badge-improve',
        dotClass: 'cl-dot-improve',
        icon: iconBolt,
      };
  }
}
</script>

<template>
  <div class="cl-root" :class="{ 'is-compact': compact }" data-changelog-card-view>
    <!-- Concise Editorial Lead Summary -->
    <div v-if="structured.headline" class="cl-headline">
      {{ structured.headline }}
    </div>

    <!-- Top Highlight Cards (Apple App Store "What's New" visual focus) -->
    <div v-if="structured.highlights.length" class="cl-highlights">
      <div
        v-for="(item, idx) in structured.highlights"
        :key="`hl-${idx}`"
        class="cl-highlight-card"
        data-changelog-highlight
      >
        <div class="cl-hl-icon" :class="categoryMeta(item.category).badgeClass">
          <Icon :icon="categoryMeta(item.category).icon" class="w-4 h-4" />
        </div>
        <div class="min-w-0 flex-1">
          <div class="flex items-center gap-1.5 flex-wrap">
            <span class="cl-hl-title">{{ item.title }}</span>
            <span class="cl-cat-pill" :class="categoryMeta(item.category).badgeClass">
              {{ categoryMeta(item.category).label }}
            </span>
          </div>
          <p v-if="item.detail" class="cl-hl-detail">{{ item.detail }}</p>
        </div>
      </div>
    </div>

    <!-- Categorized Detail Sections -->
    <div v-if="structured.groups.length" class="cl-groups">
      <div
        v-for="group in structured.groups"
        :key="group.category"
        class="cl-group-card"
        :data-changelog-group="group.category"
      >
        <div class="cl-group-head">
          <span class="cl-cat-pill" :class="categoryMeta(group.category).badgeClass">
            {{ categoryMeta(group.category).label }}
          </span>
          <span class="cl-group-count tabular-nums">{{ group.items.length }}</span>
        </div>

        <ul class="cl-list">
          <li v-for="(item, idx) in group.items" :key="`${group.category}-${idx}`" class="cl-item">
            <span class="cl-dot" :class="categoryMeta(group.category).dotClass" />
            <div class="min-w-0 flex-1">
              <span class="cl-item-title">{{ item.title }}</span>
              <span v-if="item.detail" class="cl-item-detail"> · {{ item.detail }}</span>
            </div>
          </li>
        </ul>
      </div>
    </div>
  </div>
</template>

<style scoped>
.cl-root {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.cl-root.is-compact {
  gap: 8px;
}

.cl-headline {
  font-size: 13px;
  font-weight: 600;
  line-height: 1.5;
  color: var(--text-primary);
  padding: 10px 12px;
  border-radius: 14px;
  background: var(--bg-subtle);
}

.cl-root.is-compact .cl-headline {
  font-size: 12px;
  padding: 8px 10px;
}

.cl-highlights {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.cl-highlight-card {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  padding: 11px 12px;
  border-radius: 16px;
  background: var(--bg-card);
  border: 0.5px solid var(--hairline);
}

.cl-root.is-compact .cl-highlight-card {
  padding: 9px 10px;
  border-radius: 14px;
}

.cl-hl-icon {
  width: 30px;
  height: 30px;
  border-radius: 10px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  margin-top: 1px;
}

.cl-root.is-compact .cl-hl-icon {
  width: 26px;
  height: 26px;
  border-radius: 8px;
}

.cl-hl-title {
  font-size: 13.5px;
  font-weight: 700;
  line-height: 1.35;
  color: var(--text-primary);
}

.cl-root.is-compact .cl-hl-title {
  font-size: 12.5px;
}

.cl-hl-detail {
  margin: 3px 0 0;
  font-size: 12px;
  line-height: 1.5;
  color: var(--text-secondary);
}

.cl-root.is-compact .cl-hl-detail {
  font-size: 11.5px;
}

.cl-groups {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.cl-group-card {
  padding: 10px 12px;
  border-radius: 16px;
  background: var(--bg-card);
  border: 0.5px solid var(--hairline);
}

.cl-root.is-compact .cl-group-card {
  padding: 9px 10px;
  border-radius: 14px;
}

.cl-group-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 7px;
}

.cl-group-count {
  font-size: 11px;
  font-weight: 600;
  color: var(--text-tertiary);
}

.cl-cat-pill {
  display: inline-flex;
  align-items: center;
  padding: 2px 7px;
  border-radius: 999px;
  font-size: 10.5px;
  font-weight: 700;
  line-height: 1.25;
  letter-spacing: 0.01em;
}

.cl-badge-new {
  background: rgba(52, 86, 190, 0.13);
  color: #2b4cb2;
}
.dark .cl-badge-new {
  background: rgba(107, 150, 255, 0.22);
  color: #93b8ff;
}

.cl-badge-improve {
  background: rgba(99, 102, 241, 0.13);
  color: #4f46e5;
}
.dark .cl-badge-improve {
  background: rgba(129, 140, 248, 0.22);
  color: #a5b4fc;
}

.cl-badge-fix {
  background: rgba(34, 197, 94, 0.13);
  color: #15803d;
}
.dark .cl-badge-fix {
  background: rgba(74, 222, 128, 0.20);
  color: #86efac;
}

.cl-badge-remove {
  background: rgba(245, 158, 11, 0.14);
  color: #b45309;
}
.dark .cl-badge-remove {
  background: rgba(251, 191, 36, 0.20);
  color: #fcd34d;
}

.cl-list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.cl-item {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  font-size: 12.5px;
  line-height: 1.5;
}

.cl-root.is-compact .cl-item {
  font-size: 12px;
}

.cl-dot {
  width: 5px;
  height: 5px;
  border-radius: 50%;
  margin-top: 7px;
  flex-shrink: 0;
}

.cl-dot-new {
  background: #3456be;
}
.cl-dot-improve {
  background: #6366f1;
}
.cl-dot-fix {
  background: #22c55e;
}
.cl-dot-remove {
  background: #f59e0b;
}

.cl-item-title {
  font-weight: 600;
  color: var(--text-primary);
}

.cl-item-detail {
  color: var(--text-secondary);
}
</style>
