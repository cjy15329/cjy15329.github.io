<script setup>
defineProps({
  photos: {type: Array, required: true},
  gallery: {type: Boolean, default: false},
})
const emit = defineEmits(['open'])
</script>

<template>
  <div v-if="photos.length" class="project-photo-grid" :class="{'project-photo-grid--gallery': gallery}">
    <figure v-for="photo in photos" :key="photo.id" class="project-photo">
      <button type="button" :aria-label="`查看照片 ${photo.fileName}`" @click="emit('open', photo.id)">
        <img :src="photo.thumbnailUrl" :alt="photo.fileName" loading="lazy" decoding="async" />
      </button>
      <figcaption v-if="gallery" :title="photo.fileName">{{ photo.fileName }}</figcaption>
    </figure>
  </div>
</template>

<style scoped>
.project-photo-grid { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 11px; }
.project-photo-grid--gallery { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(100%, 146px), 1fr)); gap: 15px; margin-top: 0; }
.project-photo { margin: 0; min-width: 0; }
.project-photo button { display: block; width: 64px; height: 64px; overflow: hidden; border-radius: 9px; border: 1px solid var(--line); background: var(--surface); padding: 0; cursor: zoom-in; }
.project-photo-grid--gallery button { width: 100%; height: auto; aspect-ratio: 4 / 3; }
.project-photo button:hover { border-color: var(--accent); }
.project-photo img { display: block; width: 100%; height: 100%; object-fit: cover; }
.project-photo figcaption { margin-top: 6px; color: var(--muted); font-size: .83rem; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
</style>
