try {
  await import('./development-guard.js');
  const { requireEmulators } = await import('./environment.js');
  await requireEmulators();
  await import('./app.js?v=510132');
  try {
    const { mountCompactAdminNav } = await import('./admin-compact-nav.js?v=510130');
    mountCompactAdminNav();
  } catch (error) {
    console.warn('[230MATCH] 관리자 메뉴 간소화 미적용', error);
  }
} catch (error) {
  document.body.replaceChildren();
  const message = document.createElement('p');
  message.id = 'environment-error';
  message.textContent = `230MATCH 실행 중단: ${error.message}`;
  document.body.append(message);
  console.error(error);
}
