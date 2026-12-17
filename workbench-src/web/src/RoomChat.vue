<script setup>
// 整合的 MuseChat 聊天室：以 iframe 嵌入聊天室自有 UI（挂载在同源 /roomchat/ 下）。
</script>

<template>
  <section class="roomchat glass">
    <iframe src="/roomchat/" title="聊天室" class="roomchat-frame"></iframe>
  </section>
</template>

<style scoped>
.roomchat {
  height: calc(100dvh - 10.75rem);
  min-height: 26rem;
  padding: 0;
  overflow: hidden;
  border-radius: 23px;
}
/* 电脑端：聊天室脱离卡片容器，铺满顶栏以下、侧栏以右的全部内容区 */
@media (min-width: 841px) {
  .roomchat {
    height: calc(100dvh - 4.25rem);
    min-height: 0;
    border: 0;
    border-radius: 0;
    box-shadow: none;
    background: transparent;
  }
  .roomchat::before,
  .roomchat::after { display: none; }
}
.roomchat-frame {
  display: block;
  width: 100%;
  height: 100%;
  border: 0;
}
@media (max-width: 840px) {
  .roomchat { height: calc(100dvh - 13.5rem); }
}
</style>
