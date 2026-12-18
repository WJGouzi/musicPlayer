<script setup lang="ts">
import { useRouter } from 'vue-router';
import { Icon } from '@iconify/vue';
import iconUser from '@iconify/icons-tabler/user';
import iconUsers from '@iconify/icons-tabler/users';
import { useFollowedArtistsStore, type FollowedArtist } from '@/stores/followedArtists';
import { useI18n } from '@/i18n';

const followed = useFollowedArtistsStore();
const router = useRouter();
const { t } = useI18n();

function openArtist(artist: FollowedArtist) {
  void router.push({
    path: '/artist/' + encodeURIComponent(artist.id),
    query: { name: artist.name, avatar: artist.avatar || undefined },
  });
}
</script>

<template>
  <section class="px-5 max-w-[760px] mx-auto" :aria-label="t('favorites.artists')" data-followed-artists>
    <div v-if="!followed.artists.length" class="flex flex-col items-center gap-3 px-5 pt-20 text-center text-[var(--text-secondary)]">
      <div class="grid place-items-center w-16 h-16 rounded-full bg-[var(--bg-subtle)] am-accent-text">
        <Icon :icon="iconUsers" class="w-8 h-8" />
      </div>
      <p class="m-0 text-[14px] leading-6">{{ t('favorites.emptyArtists') }}</p>
    </div>
    <div v-for="artist in followed.artists" :key="artist.id" class="flex items-center gap-3">
      <button
        type="button" class="min-w-0 flex-1 flex items-center gap-3 py-3 px-0 text-left bg-transparent border-0 am-tap"
        @click="openArtist(artist)"
      >
        <span class="shrink-0 grid place-items-center w-14 h-14 rounded-full overflow-hidden bg-[var(--bg-subtle)] text-[var(--text-secondary)]">
          <Icon :icon="iconUser" class="w-6 h-6 col-start-1 row-start-1" />
          <img v-if="artist.avatar" :src="artist.avatar" alt="" loading="lazy" class="col-start-1 row-start-1 w-14 h-14 object-cover rounded-full" />
        </span>
        <span class="truncate font-semibold text-[16px] text-[var(--text-primary)]">{{ artist.name }}</span>
      </button>
      <button
        type="button" class="shrink-0 h-11 px-0 border-0 bg-transparent am-tap"
        :aria-label="t('artist.unfollow') + ' ' + artist.name" :disabled="followed.saving" @click="followed.toggle(artist)"
      >
        <span class="inline-flex items-center px-3.5 h-8 rounded-full bg-[var(--bg-subtle)] text-[var(--text-secondary)] font-medium text-[13px]">
          {{ t('artist.unfollow') }}
        </span>
      </button>
    </div>
  </section>
</template>
