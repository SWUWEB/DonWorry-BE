import assert from 'node:assert/strict';
import test from 'node:test';
import request from 'supertest';
import jwt from 'jsonwebtoken';

process.env.NODE_ENV = 'test';
const testDatabaseUrl =
  process.env.TEST_DATABASE_URL || 'mysql://donworry:donworry@localhost:3307/donworry_test';
const testDatabaseName = decodeURIComponent(new URL(testDatabaseUrl).pathname.slice(1));
if (!testDatabaseName.endsWith('_test')) {
  throw new Error('DB write tests must run against a test database.');
}
process.env.DATABASE_URL = testDatabaseUrl;
process.env.JWT_ACCESS_SECRET = process.env.JWT_ACCESS_SECRET || 'test-access-secret';
process.env.JWT_REFRESH_SECRET = process.env.JWT_REFRESH_SECRET || 'test-refresh-secret';

const { createApp } = await import('../src/app.js');
const { prisma } = await import('../src/prisma/client.js');

const app = createApp();

const testEmail = 'wtest@ex.com';
const testLoginId = 'wtest_id';

let accessToken;
let testUser;

const cleanupTestData = async () => {
  const user = await prisma.user.findFirst({
    where: { OR: [{ email: testEmail }, { loginId: testLoginId }] },
    select: { id: true },
  });
  if (user) {
    await prisma.notification.deleteMany({ where: { userId: user.id } });
    await prisma.wishlistItem.deleteMany({ where: { userId: user.id } });
    await prisma.user.delete({ where: { id: user.id } });
  }
};

test.before(async () => {
  await cleanupTestData();

  testUser = await prisma.user.create({
    data: {
      email: testEmail,
      nickname: '위시리스트테스터',
      loginId: testLoginId,
    },
  });

  accessToken = jwt.sign(
    {
      purpose: 'access',
      userId: testUser.id.toString(),
    },
    process.env.JWT_ACCESS_SECRET,
    { expiresIn: '1h' },
  );

  const now = new Date();
  await prisma.wishlistItem.createMany({
    data: [
      {
        userId: testUser.id,
        productName: '맥북 프로 M3',
        price: 2500000,
        categoryCode: 'ELECTRONICS',
        status: 'WAITING',
        waitType: 'ONE_DAY',
        waitUntil: new Date(now.getTime() + 1000 * 60 * 60 * 24),
      },
      {
        userId: testUser.id,
        productName: '맥북 에어 M2',
        price: 1500000,
        categoryCode: 'ELECTRONICS',
        status: 'WAITING',
        waitType: 'ONE_HOUR',
        waitUntil: new Date(now.getTime() + 1000 * 60 * 60),
      },
      {
        userId: testUser.id,
        productName: '나이키 운동화',
        price: 120000,
        categoryCode: 'FASHION',
        status: 'WAITING',
        waitType: 'ONE_HOUR',
        waitUntil: new Date(now.getTime() + 1000 * 60 * 60 * 2),
      },
    ],
  });
});

test.after(async () => {
  await cleanupTestData();
  await prisma.$disconnect();
});

test('GET /api/v1/wishlist-items - 검색어(query) 조건으로 항목을 필터링하여 조회한다', async () => {
  const response = await request(app)
    .get('/api/v1/wishlist-items')
    .query({ query: '맥북' })
    .set('Authorization', `Bearer ${accessToken}`);

  assert.equal(response.status, 200);
  assert.equal(response.body.success, true);
  assert.equal(response.body.totalCount, 2);

  const items = response.body.data;
  assert.ok(Array.isArray(items));
  assert.equal(items.length, 2);
  assert.ok(items.every((item) => item.productName.includes('맥북')));
  assert.ok(items.every((item) => item.waitType === '1D' || item.waitType === '1H'));
});

test('GET /api/v1/wishlist-items - 카테고리(categoryCode) 조건으로 항목을 필터링하여 조회한다', async () => {
  const response = await request(app)
    .get('/api/v1/wishlist-items')
    .query({ categoryCode: 'ELECTRONICS' })
    .set('Authorization', `Bearer ${accessToken}`);

  assert.equal(response.status, 200);
  assert.equal(response.body.success, true);
  assert.equal(response.body.totalCount, 2);

  const items = response.body.data;
  assert.ok(Array.isArray(items));
  assert.equal(items.length, 2);
  assert.ok(items.every((item) => item.categoryCode === 'ELECTRONICS'));
});

test('GET /api/v1/wishlist-items - categoryCode가 ALL일 경우 전체 항목을 조회한다', async () => {
  const response = await request(app)
    .get('/api/v1/wishlist-items')
    .query({ categoryCode: 'ALL' })
    .set('Authorization', `Bearer ${accessToken}`);

  assert.equal(response.status, 200);
  assert.equal(response.body.success, true);
  assert.equal(response.body.totalCount, 3);
  assert.equal(response.body.data.length, 3);
});

test('GET /api/v1/wishlist-items - 정렬 및 페이징 조건에 맞게 조회하고 totalCount를 반환한다', async () => {
  const response = await request(app)
    .get('/api/v1/wishlist-items')
    .query({ sort: 'NAME_ASC', page: 1, limit: 2 })
    .set('Authorization', `Bearer ${accessToken}`);

  assert.equal(response.status, 200);
  assert.equal(response.body.success, true);
  assert.equal(response.body.totalCount, 3);

  const items = response.body.data;
  assert.ok(Array.isArray(items));
  assert.equal(items.length, 2);
  assert.equal(items[0].productName, '나이키 운동화');
  assert.equal(items[1].productName, '맥북 에어 M2');
});

test('GET /api/v1/wishlist-items - 대기시간 마감임박순(DEADLINE_ASC) 정렬을 검증한다', async () => {
  const response = await request(app)
    .get('/api/v1/wishlist-items')
    .query({ sort: 'DEADLINE_ASC', page: 1, limit: 3 })
    .set('Authorization', `Bearer ${accessToken}`);

  assert.equal(response.status, 200);
  assert.equal(response.body.success, true);

  const items = response.body.data;
  assert.equal(items.length, 3);

  assert.equal(items[0].productName, '맥북 에어 M2');
  assert.equal(items[1].productName, '나이키 운동화');
  assert.equal(items[2].productName, '맥북 프로 M3');
  assert.equal(items[0].waitType, '1H');
});

test('GET /api/v1/wishlist-items - 검색, 카테고리, 정렬, 페이징(2페이지) 조합 조건 시 올바른 totalCount와 목록을 반환한다', async () => {
  const response = await request(app)
    .get('/api/v1/wishlist-items')
    .query({
      query: '맥북',
      categoryCode: 'ELECTRONICS',
      sort: 'NAME_ASC',
      page: 2,
      limit: 1,
    })
    .set('Authorization', `Bearer ${accessToken}`);

  assert.equal(response.status, 200);
  assert.equal(response.body.success, true);
  assert.equal(response.body.totalCount, 2);

  const items = response.body.data;
  assert.ok(Array.isArray(items));
  assert.equal(items.length, 1);
  assert.equal(items[0].productName, '맥북 프로 M3');
  assert.equal(items[0].waitType, '1D');
});

test('PATCH 위시리스트 - 같은 대기 시간으로 내용을 수정하면 종료 시각과 알림이 유지된다', async () => {
  const waitUntil = new Date(Date.now() + 2 * 24 * 60 * 60 * 1000);
  const item = await prisma.wishlistItem.create({
    data: {
      userId: testUser.id,
      productName: '대기 중인 상품',
      categoryCode: 'FASHION',
      waitType: 'THREE_DAYS',
      waitUntil,
    },
  });
  const notification = await prisma.notification.create({
    data: {
      userId: testUser.id,
      wishlistItemId: item.id,
      notificationType: 'TEMPTATION',
      title: '알림',
      body: '기존 알림',
      notifyAt: waitUntil,
    },
  });

  const response = await request(app)
    .patch(`/api/v1/wishlist-items/${item.id}`)
    .set('Authorization', `Bearer ${accessToken}`)
    .send({ reason: '수정한 이유', waitType: '3D' });

  assert.equal(response.status, 200);
  assert.equal(response.body.data.reason, '수정한 이유');
  const updated = await prisma.wishlistItem.findUnique({ where: { id: item.id } });
  const updatedNotification = await prisma.notification.findUnique({
    where: { id: notification.id },
  });
  assert.equal(updated.waitUntil.getTime(), item.waitUntil.getTime());
  assert.equal(updatedNotification.notifyAt.getTime(), notification.notifyAt.getTime());
});

test('PATCH 위시리스트 - 대기 시간 설정을 변경하면 종료 시각과 알림이 갱신된다', async () => {
  const item = await prisma.wishlistItem.create({
    data: {
      userId: testUser.id,
      productName: '변경할 상품',
      categoryCode: 'FASHION',
      waitType: 'THREE_DAYS',
      waitUntil: new Date(Date.now() + 2 * 24 * 60 * 60 * 1000),
    },
  });
  const notification = await prisma.notification.create({
    data: {
      userId: testUser.id,
      wishlistItemId: item.id,
      notificationType: 'TEMPTATION',
      title: '알림',
      body: '기존 알림',
      notifyAt: item.waitUntil,
    },
  });
  const before = Date.now();
  const response = await request(app)
    .patch(`/api/v1/wishlist-items/${item.id}`)
    .set('Authorization', `Bearer ${accessToken}`)
    .send({ waitType: '1D' });
  const after = Date.now();

  assert.equal(response.status, 200);
  const updated = await prisma.wishlistItem.findUnique({ where: { id: item.id } });
  const updatedNotification = await prisma.notification.findUnique({
    where: { id: notification.id },
  });
  assert.equal(updated.waitType, 'ONE_DAY');
  assert.ok(updated.waitUntil.getTime() >= before + 24 * 60 * 60 * 1000 - 1000);
  assert.ok(updated.waitUntil.getTime() <= after + 24 * 60 * 60 * 1000 + 1000);
  assert.equal(updatedNotification.notifyAt.getTime(), updated.waitUntil.getTime());
});

test('대기 시간이 만료된 항목의 대기 유형을 변경하면 새 알림을 예약하고 기존 알림은 유지한다', async () => {
  const item = await prisma.wishlistItem.create({
    data: {
      userId: testUser.id,
      productName: '만료된 상품',
      categoryCode: 'FASHION',
      status: 'WAITING',
      waitType: 'ONE_HOUR',
      waitUntil: new Date(Date.now() - 60_000),
    },
  });
  const oldNotification = await prisma.notification.create({
    data: {
      userId: testUser.id,
      wishlistItemId: item.id,
      notificationType: 'TEMPTATION',
      title: '이전 알림',
      body: '이전 알림 내용',
      notifyAt: item.waitUntil,
      isRead: true,
      readAt: new Date(),
    },
  });

  const response = await request(app)
    .patch(`/api/v1/wishlist-items/${item.id}`)
    .set('Authorization', `Bearer ${accessToken}`)
    .send({ productName: '변경된 상품', waitType: '1D' });

  assert.equal(response.status, 200);
  const updated = await prisma.wishlistItem.findUnique({ where: { id: item.id } });
  const notifications = await prisma.notification.findMany({
    where: { wishlistItemId: item.id },
    orderBy: { id: 'asc' },
  });
  assert.equal(updated.waitType, 'ONE_DAY');
  assert.ok(updated.waitUntil.getTime() > Date.now());
  assert.equal(notifications.length, 2);
  assert.equal(notifications[0].id, oldNotification.id);
  assert.equal(notifications[0].notifyAt.getTime(), oldNotification.notifyAt.getTime());
  assert.equal(notifications[0].body, oldNotification.body);
  assert.equal(notifications[0].isRead, true);
  assert.equal(notifications[1].notifyAt.getTime(), updated.waitUntil.getTime());
  assert.equal(notifications[1].isRead, false);
  assert.equal(
    notifications[1].body,
    "'변경된 상품' 대기 시간이 끝났어요. 아직도 사고 싶으신가요?",
  );
});

test('만료된 항목의 이름만 수정할 때는 지난 알림을 수정하거나 새로 예약하지 않는다', async () => {
  const item = await prisma.wishlistItem.create({
    data: {
      userId: testUser.id,
      productName: '이전 상품',
      categoryCode: 'FASHION',
      waitType: 'ONE_HOUR',
      waitUntil: new Date(Date.now() - 60_000),
    },
  });
  const notification = await prisma.notification.create({
    data: {
      userId: testUser.id,
      wishlistItemId: item.id,
      notificationType: 'TEMPTATION',
      title: '이전 알림',
      body: '기존 내용',
      notifyAt: item.waitUntil,
    },
  });
  const response = await request(app)
    .patch(`/api/v1/wishlist-items/${item.id}`)
    .set('Authorization', `Bearer ${accessToken}`)
    .send({ productName: '새 상품', waitType: '1H' });
  assert.equal(response.status, 200);
  const notifications = await prisma.notification.findMany({ where: { wishlistItemId: item.id } });
  assert.equal(notifications.length, 1);
  assert.equal(notifications[0].id, notification.id);
  assert.equal(notifications[0].body, notification.body);
});

for (const includeWaitType of [false, true]) {
  test(`상품명만 변경하면 대기 시간은 유지하고 예약 알림 문구를 갱신한다 (대기 유형 포함: ${includeWaitType})`, async () => {
    const item = await prisma.wishlistItem.create({
      data: {
        userId: testUser.id,
        productName: '이전 상품',
        categoryCode: 'FASHION',
        waitType: 'THREE_DAYS',
        waitUntil: new Date(Date.now() + 2 * 86400000),
      },
    });
    const notification = await prisma.notification.create({
      data: {
        userId: testUser.id,
        wishlistItemId: item.id,
        notificationType: 'TEMPTATION',
        title: '결단의 시간이 왔어요!',
        body: "'이전 상품' 대기 시간이 끝났어요. 아직도 사고 싶으신가요?",
        notifyAt: item.waitUntil,
      },
    });
    const response = await request(app)
      .patch(`/api/v1/wishlist-items/${item.id}`)
      .set('Authorization', `Bearer ${accessToken}`)
      .send({ productName: '새 상품', ...(includeWaitType ? { waitType: '3D' } : {}) });
    assert.equal(response.status, 200);
    const updated = await prisma.wishlistItem.findUnique({ where: { id: item.id } });
    const updatedNotification = await prisma.notification.findUnique({
      where: { id: notification.id },
    });
    assert.equal(updated.waitUntil.getTime(), item.waitUntil.getTime());
    assert.equal(updatedNotification.notifyAt.getTime(), notification.notifyAt.getTime());
    assert.equal(
      updatedNotification.body,
      "'새 상품' 대기 시간이 끝났어요. 아직도 사고 싶으신가요?",
    );
  });
}

test('동시 대기 유형 변경 시 유형과 종료·알림 시각이 일치한다', async () => {
  const item = await prisma.wishlistItem.create({
    data: {
      userId: testUser.id,
      productName: '동시 수정 상품',
      categoryCode: 'FASHION',
      waitType: 'THREE_DAYS',
      waitUntil: new Date(Date.now() + 2 * 86400000),
    },
  });
  const notification = await prisma.notification.create({
    data: {
      userId: testUser.id,
      wishlistItemId: item.id,
      notificationType: 'TEMPTATION',
      title: '알림',
      body: '기존 알림',
      notifyAt: item.waitUntil,
    },
  });
  const before = Date.now();
  const patchItem = (waitType) =>
    request(app)
      .patch(`/api/v1/wishlist-items/${item.id}`)
      .set('Authorization', `Bearer ${accessToken}`)
      .send({ waitType });
  const responses = await Promise.all([patchItem('1D'), patchItem('3D')]);
  const after = Date.now();
  assert.ok(responses.every((response) => response.status === 200));
  const updated = await prisma.wishlistItem.findUnique({ where: { id: item.id } });
  const updatedNotification = await prisma.notification.findUnique({
    where: { id: notification.id },
  });
  if (updated.waitType === 'ONE_DAY') {
    assert.ok(updated.waitUntil.getTime() >= before + 86400000 - 1000);
    assert.ok(updated.waitUntil.getTime() <= after + 86400000 + 1000);
  } else {
    assert.equal(updated.waitType, 'THREE_DAYS');
    assert.ok(updated.waitUntil.getTime() >= before + 3 * 86400000 - 1000);
    assert.ok(updated.waitUntil.getTime() <= after + 3 * 86400000 + 1000);
  }
  assert.equal(updatedNotification.notifyAt.getTime(), updated.waitUntil.getTime());
});
