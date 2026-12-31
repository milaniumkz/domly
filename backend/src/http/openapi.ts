export const openApiSpec = {
  openapi: '3.0.0',
  info: {
    title: 'DomLY Backend API',
    version: '1.0.0',
    description: 'REST API для backend без Firebase. Firebase используется только для FCM push.',
  },
  servers: [{ url: '/api/v1' }],
  externalDocs: {
    description: 'Root smoke endpoints: GET /health, GET /ready',
  },
  components: {
    securitySchemes: {
      bearerAuth: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' },
    },
    schemas: {
      Success: {
        type: 'object',
        properties: { ok: { type: 'boolean', example: true }, data: { type: 'object' } },
      },
      Error: {
        type: 'object',
        properties: {
          ok: { type: 'boolean', example: false },
          code: { type: 'string', example: 'not_found' },
          message: { type: 'string', example: 'Запись не найдена.' },
          messageRu: { type: 'string', example: 'Запись не найдена.' },
          messageKk: { type: 'string', example: 'Жазба табылмады.' },
        },
      },
    },
  },
  paths: {
    '/admin/reports/conversions': {get:{...secured('Регистрации, заказы и оплаты'),responses:okError()}},
    '/admin/reports/installs': {get:{...secured('Первые запуски и покупки за 90 дней'),responses:okError()}},
    '/admin/users/{id}/conversions': {get:{...secured('История клиента'),parameters:[path('id')],responses:okError()}},
    '/measurement/open': {post:{summary:'Первый запуск',responses:okError()}},
    '/measurement/link': {post:{...secured('Связать установку с клиентом'),responses:okError()}},
    '/measurement/config': {get:{summary:'Доступность оценки рекламы',responses:okError()}},
    '/measurement/payment': {post:{...secured('Передать параметры приложения для своего платежа'),requestBody:jsonBody({paymentId:'00000000-0000-4000-8000-000000000000',consent:true,extinfo:['a2','com.domly.customer','1.0','1','14','','ru_KZ','','','','','','','','','']}),responses:okError()}},
    '/measurement/disable': {post:{...secured('Отменить ожидающие события клиента'),responses:okError()}},
    '/gifts/config': {get:{summary:'Доступность покупки подарочных сертификатов',responses:okError()}},
    '/gifts/checkout-balance': {post:{...secured('Доступный подарочный баланс для оплаты'),responses:okError()}},
    '/gifts/my': {get:{...secured('Мои отправленные и полученные сертификаты'),responses:okError()}},
    '/gifts': {post:{...secured('Создать платёж за сертификат'),requestBody:jsonBody({amount:25000,recipientPhone:'+77000000000',idempotencyKey:'purchase-key'}),responses:okError()}},
    '/gifts/{id}/send': {post:{...secured('Отправить купленный сертификат зарегистрированному получателю'),parameters:[path('id')],responses:okError()}},
    '/gifts/{id}/redeem': {post:{...secured('Активировать полученный сертификат после подтверждения площади'),parameters:[path('id')],responses:okError()}},
    '/gifts/{id}/refresh-payment': {post:{...secured('Обновить статус оплаты своего сертификата'),parameters:[path('id')],responses:okError()}},
    '/gifts/{id}/pdf': {get:{...secured('Скачать PDF оплаченного сертификата'),parameters:[path('id')],responses:{'200':{description:'PDF сертификата'}}}},
    '/gifts/open/{id}': {get:{summary:'Страница перехода в клиентское приложение',parameters:[path('id')],responses:{'200':{description:'Страница DomLY'}}}},

    '/admin/certificates': {get:{...secured('Подарочные сертификаты, только администраторы'),parameters:[query('status','awaiting_activation'),query('q','500'),query('offset','0')],responses:okError()}},
    '/admin/push-campaigns': {get:{...secured('История push-рассылок и обработка очереди, только администраторы'),parameters:[query('limit','20'),query('offset','0')],responses:okError()},post:{...secured('Создать рассылку: audience customer/cleaner/all, title, body, requestKey, expectedRecipients, scheduledAt (необязательно, ISO 8601 с часовым поясом); повтор ключа не дублирует отправку'),responses:okError()}},
    '/admin/push-campaigns/preview': {post:{...secured('Проверить заголовок, текст и число получателей; уведомления не создаются'),responses:okError()}},
    '/admin/calendar/orders/{id}/transfer-candidates': {get:{...secured('Доступные уборщицы для передачи; fromCleanerId — текущая участница'),parameters:[path('id'),query('fromCleanerId','uuid')],responses:okError()}},
    '/admin/calendar/transfer': {post:{...secured('Передать заказ: orderId, fromCleanerId, toCleanerId; с проверкой нагрузки и уведомлениями'),responses:okError()}},
    '/admin/calendar/swap': {post:{...secured('Атомарный обмен: moves из двух встречных передач; при конфликте ничего не меняется'),responses:okError()}},
    '/admin/calendar': {get:{...secured('Календарь клинеров: все записи, доли площади и утверждённые графики; только администраторы'),parameters:[query('from','2026-11-01'),query('to','2026-11-30')],responses:okError()}},
    '/admin/cancelled-sales': {get:{...secured('Отменённые счета и заказы: только администраторы'),parameters:['kind','search','dateFrom','dateTo','sort','limit','offset'].map(name=>query(name,'')),responses:okError()}},
    '/admin/customer-crm': {get:{...secured('Клиенты CRM: только администраторы'),parameters:['search','dateFrom','dateTo','stage','account','purchase','area','notes','profile','sort','city','house','paidMin','paidMax','limit','offset'].map(name=>query(name,'')),responses:okError()}},
    '/admin/customer-crm/{id}': {patch:{...secured('Изменить этап клиента; stage и revision обязательны'),parameters:[path('id')],responses:okError()}},
    '/admin/customer-crm/{id}/notes': {get:{...secured('Личные заметки администраторов'),parameters:[path('id'),query('limit','50'),query('offset','0')],responses:okError()},post:{...secured('Добавить личную заметку; body — текст'),parameters:[path('id')],responses:okError()}},
    '/admin/customer-crm/{id}/notes/{noteId}': {patch:{...secured('Редактировать личную заметку; body и revision обязательны'),parameters:[path('id'),path('noteId')],responses:okError()}},
    '/payments/bcc/return': {
      get: {summary:'Возврат с платёжной страницы BCC; статус проверяется у банка',responses:{'303':{description:'Возврат в историю платежей'}}},
      post: {summary:'Возврат BCC через форму',responses:{'303':{description:'Возврат в историю платежей'}}},
    },
    '/orders/{id}/addons': {post:{...secured('Обновить дополнительные услуги заказа'),responses:okError()}},
    '/admin/referrals': {get:{...secured('Реферальная статистика'),responses:okError()}},
    '/packages/my/{id}/freeze': {post: {...secured('Заморозить собственный пакет'),responses: okError()}},
    '/packages/quote': {
      post: { summary: 'Серверный расчёт пакета и дополнительных услуг', responses: okError() },
    },

    '/admin/files/preview': {get:{...secured('Защищённый просмотр файла'),responses:okError()}},
    '/geo/zones': {get:{summary:'Активные рабочие районы',responses:okError()}},
    '/geo/cities': {
      get: { summary: 'Справочник городов Казахстана', parameters: [query('search', 'Астана'), query('limit', '200'), query('offset', '0')], responses: okError() },
    },

    '/geo/reverse': {
      get: { summary: 'Адрес по координатам', responses: okError() },
    },

    '/admin/videos': {
      get: { summary: 'Управление каталогом видео', responses: okError() },
      post: { summary: 'Сохранить видео', responses: okError() },
    },

    '/training/videos/{id}': {
      get: { summary: 'Карточка видео', responses: okError() },
    },

    '/training/videos': {
      get: { summary: 'Каталог обучающих видео', responses: okError() },
    },

    '/geo/houses/{id}/invite': {
      post: { summary: 'Ссылка приглашения в дом', responses: okError() },
    },

    '/geo/houses/{id}/waitlist': {
      get: { summary: 'Собственная заявка на подключение', responses: okError() },
      post: { summary: 'Вступить в очередь дома', responses: okError() },
    },

    '/geo/houses/{id}/stats': {
      get: { summary: 'Статистика подключения дома', responses: okError() },
    },

    '/referrals': {
      get: { summary: 'Реферальная ссылка и статистика', responses: okError() },
      post: { summary: 'Применить реферальный код', responses: okError() },
    },

    '/auth/otp/request': {
      post: {
        summary: 'Отправить OTP через WAPI',
        requestBody: jsonBody({ phone: '+77052597368' }),
        responses: okError(),
      },
    },
    '/auth/otp/verify': {
      post: {
        summary: 'Проверить OTP и выдать JWT',
        requestBody: jsonBody({ phone: '+77052597368', code: '123456', role: 'customer' }),
        responses: okError(),
      },
    },
    '/auth/password/login': {
      post: {
        summary: 'Вход админа/уборщицы по паролю',
        requestBody: jsonBody({ phone: '+77781110170', password: 'secret' }),
        responses: okError(),
      },
    },
    '/auth/password/change': { post: { summary: 'Смена временного пароля с отзывом всех сеансов', security: [{bearerAuth:[]}], requestBody: {required:true,content:{'application/json':{schema:{type:'object',required:['currentPassword','newPassword'],properties:{currentPassword:{type:'string',writeOnly:true},newPassword:{type:'string',minLength:12,maxLength:128,writeOnly:true}}}}}}, responses:{200:{description:'Пароль изменён; требуется повторный вход'},403:{description:'Текущий пароль не подтверждён'}} } },
    '/auth/refresh': {
      post: {
        summary: 'Обновить access/refresh токены',
        requestBody: jsonBody({ refreshToken: '...' }),
        responses: okError(),
      },
    },
    '/auth/logout': {
      post: {
        ...secured('Выйти из аккаунта, отозвать refresh-сессию и отключить FCM token'),
        requestBody: jsonBody({ refreshToken: '...', deviceToken: 'fcm-token', allDevices: false }),
      },
    },
    '/me': {
      delete: { ...secured('Закрыть доступ к своему аккаунту; поддержка может восстановить его 30 дней, затем контакты обезличиваются'), responses: okError() },
      get: secured('Текущий пользователь'),
      patch: {
        ...secured('Обновить профиль пользователя'),
        requestBody: jsonBody({ fullName: 'Иван Иванов', email: 'client@example.kz', language: 'ru' }),
      },
    },
    '/me/settings': {
      get: secured('Настройки текущего пользователя'),
      patch: {
        ...secured('Обновить настройки пользователя: язык, обучение, уведомления'),
        requestBody: jsonBody({ language: 'kk', trainingCompleted: true, notificationsEnabled: true }),
      },
    },
    '/push/device-token/refresh': {
      post: {
        summary: 'Фоновая синхронизация FCM token без обновления сеанса входа',
        description: 'Требует registrationId/registrationSecret, выдаваемые при регистрации устройства. Для первоначального перехода допустимы действующий refreshToken и userId. Разрешение ограничено одним устройством и отзывается при выходе.',
        requestBody: jsonBody({ platform: 'ios', token: 'fcm-token', registrationId: 'device-uuid', registrationSecret: 'push-only-secret' }),
        responses: okError(),
      },
    },
    '/push/device-token/revoke': {
      post: {
        summary: 'Отозвать фоновую регистрацию устройства после выхода',
        requestBody: jsonBody({ registrationId: 'device-uuid', registrationSecret: 'push-only-secret' }),
        responses: okError(),
      },
    },
    '/me/device-tokens': {
      post: {
        ...secured('Сохранить FCM token устройства'),
        requestBody: jsonBody({ platform: 'android', token: 'fcm-token' }),
      },
    },
    '/me/device-tokens/{token}': {
      delete: secured('Отключить FCM token устройства'),
    },
    '/files': {
      post: {
        ...secured('Загрузить файл в MinIO'),
        requestBody: multipartBody({ file: 'binary', folder: 'documents' }),
      },
    },
    '/users': {
      get: {
        ...secured('Админ: список пользователей с фильтрами'),
        parameters: [query('role', 'customer'), query('search', '7705')],
      },
    },
    '/users/{id}': {
      get: { ...secured('Админ: карточка пользователя'), parameters: [path('id')] },
    },
    '/addresses': {
      get: secured('Адреса текущего пользователя'),
      post: {
        ...secured('Добавить адрес пользователя'),
        requestBody: jsonBody({ city: 'Астана', street: 'Кабанбай батыра', house: '29/2', apartment: '12', area: 70 }),
      },
    },
    '/addresses/{id}/select': {post: {...secured('Выбрать квартиру для главной и новых покупок; пакеты и проверки других квартир сохраняются'),parameters:[path('id')],responses:okError()}},
    '/addresses/{id}': {
      patch: {
        ...secured('Обновить адрес пользователя'),
        parameters: [path('id')],
        requestBody: jsonBody({ area: 75, apartment: '12' }),
      },
    },
    '/bonus/history': { get: secured('История бонусов клиента: начисления, списания, возвраты') },
    '/bonus/transactions': {
      post: {
        ...secured('Создать бонусную транзакцию backend-правилами'),
        requestBody: jsonBody({ userId: 'uuid', amount: 2000, type: 'credit', reasonRu: 'Бонус' }),
      },
    },
    '/packages/my': { get: secured('Активные и купленные пакеты клиента') },
    '/packages/my/{id}': {
      patch: {
        ...secured('Обновить клиентский пакет: площадь, статус, перерасчёт'),
        parameters: [path('id')],
        requestBody: jsonBody({ area: 80, status: 'active' }),
      },
    },
    '/cleaner/work-schedule': {
      get:secured('Текущая и следующая недели работы и статусы согласования'),
      post:{...secured('Отправить неделю работы на одобрение'),requestBody:jsonBody({weekStart:'2026-10-26',days:[],clientRequestId:'unique-key'})},
    },
    '/admin/notification-target/{type}/{id}': {get: {...secured('Админ: запись, связанная с уведомлением'), parameters:[path('type'), path('id')]}},
    '/admin/work-schedules':{get:secured('Заявки на одобрение графиков уборщиц')},
    '/admin/work-schedules/{id}/review':{post:{...secured('Одобрить или отклонить график'),parameters:[path('id')],requestBody:jsonBody({decision:'approved',comment:''})}},
    '/cleaner/profile': {
      get: secured('Профиль уборщицы'),
      patch: {
        ...secured('Обновить профиль, районы и настройки звука уборщицы'),
        requestBody: jsonBody({ fullName: 'Анна', soundVolume: 80, alarmSound: 'system' }),
      },
    },
    '/cleaner/profile-photo': {post:{...secured('Отправить собственное селфи на отдельное одобрение'),requestBody:jsonBody({url:'https://domly.kz/api/v1/files/media?key=...'})}},
    '/admin/cleaner-photos': {get:secured('Новые фото уборщиц на проверку')},
    '/admin/cleaner-photos/{id}/review': {post:{...secured('Одобрить или отклонить фото без смены верификации'),parameters:[path('id')],requestBody:jsonBody({status:'approved'})}},
    '/admin/videos/upload': {post:{...secured('Загрузить обучающее видео MP4 или WebM до 50 МБ'),requestBody:multipartBody({file:'binary'})}},
    '/cleaner/documents': {
      post: {
        ...secured('Загрузить документ уборщицы'),
        requestBody: multipartBody({ file: 'binary', type: 'identity' }),
      },
    },
    '/cleaner/verification': {
      post: {
        ...secured('Отправить документы уборщицы на верификацию по URL уже загруженных файлов'),
        requestBody: jsonBody({ idCardFront: 'https://files.example/id-front.jpg', idCardBack: 'https://files.example/id-back.jpg' }),
      },
    },
    '/app/config': {
      get: {
        summary: 'Backend-driven конфигурация приложения, каталог, переводы и правила',
        parameters: [{ name: 'lang', in: 'query', schema: { type: 'string', enum: ['ru', 'kk'] } }],
        responses: okError(),
      },
    },
    '/app/seasonal-theme': { get: { summary: 'Сезонная тема клиентского приложения', responses: okError() } },
    '/app/bootstrap': {
      get: {
        summary: 'Полный bootstrap для тонкого клиента: runtime-правила, переводы, каталог, баннеры, акции и страницы с ETag',
        parameters: [{ name: 'lang', in: 'query', schema: { type: 'string', enum: ['ru', 'kk'] } }],
        responses: {
          200: { description: 'Bootstrap payload' },
          304: { description: 'Bootstrap не изменился' },
          ...okError(),
        },
      },
    },
    '/app/versions': {
      get: {
        summary: 'Лёгкая проверка версий settings/translations/catalog/content с ETag',
        responses: {
          200: { description: 'Versions payload' },
          304: { description: 'Версии не изменились' },
          ...okError(),
        },
      },
    },
    '/app/runtime-config': {
      get: {
        summary: 'Лёгкий backend-driven runtime-конфиг UI/оплаты/записи/поиска/переводов с ETag для обновлений без релиза приложения',
        parameters: [{ name: 'lang', in: 'query', schema: { type: 'string', enum: ['ru', 'kk'] } }],
        responses: {
          200: { description: 'Runtime config' },
          304: { description: 'Конфиг не изменился' },
          ...okError(),
        },
      },
    },
    '/realtime': {
      get: {
        summary: 'SSE события пользователя. Для Web EventSource можно передать access_token в query.',
        parameters: [query('access_token', 'jwt-access-token')],
        responses: okError(),
      },
    },
    '/geo/address-suggestions': {
      get: {
        summary: 'Подсказки адресов: подключённые дома, затем OSM/Yandex fallback',
        parameters: [
          query('search', 'Сдык 39'),
          query('city', 'Астана'),
          query('lat', '51.128'),
          query('lng', '71.43'),
          query('radiusKm', '50'),
          query('limit', '10'),
        ],
        responses: okError(),
      },
    },
    '/geo/connected-houses': {
      get: {
        summary: 'Поиск подключённых домов',
        parameters: [query('city', 'Астана'), query('search', 'Кабанбай')],
        responses: okError(),
      },
    },
    '/geo/service-address-requests': {
      post: {
        ...secured('Создать заявку клиента на подключение адреса/дома'),
        requestBody: jsonBody({ residentialComplex: 'ЖК Example', address: 'Кабанбай батыра 29', city: 'Астана', area: 70 }),
      },
    },
    '/order-requests': {
      post: {
        ...secured('Создать заявку на заказ/подключение из тонкого клиента'),
        requestBody: jsonBody({ type: 'quality_check', addressId: 'uuid', requestedDate: '2026-09-25' }),
      },
    },
    '/catalog/packages': { get: { summary: 'Активные пакеты', responses: okError() } },
    '/catalog/addons': { get: { summary: 'Активные доп. услуги', responses: okError() } },
    '/catalog/banners': {
      get: { summary: 'Активные баннеры по placement', parameters: [query('placement', 'home_top')], responses: okError() },
    },
    '/translations': { get: { summary: 'Публичный словарь переводов RU/KK', responses: okError() } },
    '/packages/{id}/booking-options': {
      get: { ...secured('Даты и время разовой или специальной уборки перед оплатой'), parameters: [path('id')] },
    },
    '/packages/purchase': {
      post: {
        ...secured('Купить пакет'),
        description: 'Для тарифа с features.requiresConsent передайте актуальный consentVersion из /catalog/packages в acceptedTermsVersion. Устаревшее или отсутствующее согласие отклоняется до создания оплаты.',
        requestBody: jsonBody({ packageId: 'uuid', addressId: 'uuid', provider: 'kaspi', acceptedTermsVersion: 'consentVersion из каталога', selectedBooking: { date: '2026-12-04', startTime: '10:00' } }),
      },
    },
    '/orders': {
      get: secured('Список заказов текущего пользователя'),
      post: {
        ...secured('Создать уборку из активного пакета'),
        requestBody: jsonBody({ customerPackageId: 'uuid', date: '2026-09-25', startTime: '10:00', addons: [{ addonId: 'uuid', quantity: 1 }] }),
      },
    },
    '/cleaner/orders': { get: secured('Уборщица: подтверждённые и предложенные заказы') },
    '/orders/{id}/details': { get: { ...secured('Детали заказа для клиента, уборщицы или админа'), parameters: [path('id')] } },
    '/orders/{id}/pay': {
      post: {
        ...secured('Оплатить заказ Kaspi/BCC/бонусами'),
        parameters: [path('id')],
        requestBody: jsonBody({ provider: 'kaspi', useBonus: true, requestedBonus: 5000, invoicePhone: '77052597368' }),
      },
    },
    '/booking-cutoff': {get:secured('Последний день с истёкшим сроком бесплатной отмены')},
    '/orders/{id}/cancellation-policy': { get: { ...secured('Условия отмены и версия заказа для подтверждения'),parameters:[path('id')] } },
    '/orders/{id}/cancel': { post: { ...secured('Отмена заказа. При поздней отмене клиент передаёт revision и confirmForfeit=true. Для возврата уборки администратор передаёт keepVisit=true и packageId купленного пакета'), parameters: [path('id')] } },
    '/orders/{id}/confirm-start': {
      post: {
        ...secured('Клиент: подтвердить или отклонить старт уборки'),
        parameters: [path('id')],
        requestBody: jsonBody({ confirmed: true }),
      },
    },
    '/orders/{id}/offer-next-cleaner': { post: { ...secured('Админ: передать заказ следующей доступной уборщице'), parameters: [path('id')] } },
    '/orders/{id}/offers/accept': { post: { ...secured('Уборщица: принять предложение заказа по orderId'), parameters: [path('id')] } },
    '/orders/{id}/offers/decline': { post: { ...secured('Уборщица: отклонить предложение заказа по orderId'), parameters: [path('id')], requestBody: jsonBody({ reason: 'busy' }) } },
    '/orders/{id}/checklist': {
      get: { ...secured('Чек-лист заказа с базовыми пунктами и выбранными допами'), parameters: [path('id')] },
      post: {
        ...secured('Сохранить чек-лист заказа'),
        parameters: [path('id')],
        requestBody: jsonBody({ items: [{ title: 'Протереть пыль', checked: true }] }),
      },
    },
    '/orders/{id}/reschedule': {
      post: {
        ...secured('Предложить или подтвердить перенос времени заказа'),
        parameters: [path('id')],
        requestBody: jsonBody({ date: '2026-09-25', startTime: '12:00' }),
      },
    },
    '/orders/{id}/notify': {
      post: {
        ...secured('Отправить сервисное уведомление по заказу'),
        parameters: [path('id')],
        requestBody: jsonBody({ type: 'order_updated', bodyRu: 'Детали уборки обновлены' }),
      },
    },
    '/orders/{id}/addon-requests': {
      post: {
        ...secured('Уборщица/клиент: предложить или заказать доп. услуги по активной уборке'),
        parameters: [path('id')],
        requestBody: jsonBody({ addons: [{ addonId: 'uuid', quantity: 1 }] }),
      },
    },
    '/orders/{id}/addon-requests/approve': { post: { ...secured('Клиент/админ: подтвердить заявку на допы'), parameters: [path('id')] } },
    '/orders/{id}/addon-requests/reject': { post: { ...secured('Клиент/админ: отклонить заявку на допы'), parameters: [path('id')] } },
    '/addon-requests': { get: secured('Список заявок на доп. услуги') },
    '/orders/{id}/checklist/items/{itemId}': {
      patch: {
        ...secured('Уборщица/админ: отметить пункт чек-листа'),
        parameters: [path('id'), path('itemId')],
        requestBody: jsonBody({ checked: true }),
      },
    },
    '/files/media': {get:{summary:'Read a storage file using an expiring signed capability',parameters:[{in:'query',name:'key',required:true,schema:{type:'string'}},{in:'query',name:'expires',required:true,schema:{type:'integer'}},{in:'query',name:'signature',required:true,schema:{type:'string'}}],responses:{'200':{description:'File bytes'},'403':{description:'Invalid or expired signature'}}}},
    '/orders/{id}/photo-report': {
      get: { ...secured('Фотоотчёт по заказу'), parameters: [path('id')] },
      post: {
        ...secured('Уборщица/админ: отправить фотоотчёт по заказу'),
        parameters: [path('id')],
        requestBody: jsonBody({ photoUrls: ['https://files.domly.kz/report-1.jpg', 'https://files.domly.kz/report-2.jpg', 'https://files.domly.kz/report-3.jpg'] }),
      },
    },
    '/orders/{id}/status': {
      post: {
        ...secured('Уборщица/админ: сменить статус заказа'),
        parameters: [path('id')],
        requestBody: jsonBody({ status: 'in_progress', comment: 'Начала уборку' }),
      },
    },
    '/preorders': {
      get: secured('Список предварительных записей'),
      post: {
        ...secured('Создать предварительную запись'),
        requestBody: jsonBody({ addressId: 'uuid', packageId: 'uuid', desiredDate: '2026-09-25', desiredTime: '10:00', area: 70 }),
      },
    },
    '/preorders/{id}/pay': {
      post: {
        ...secured('Оплатить предварительную запись и активировать пакет после подтверждения платежа'),
        parameters: [path('id')],
        requestBody: jsonBody({ provider: 'kaspi', invoicePhone: '77052597368' }),
      },
    },
    '/preorders/{id}/cancel': { post: { ...secured('Отменить предварительную запись клиентом'), parameters: [path('id')] } },
    '/scheduling/availability-revision': { get: {
      ...secured('Версия графика и занятости для обновления календаря'),
      parameters: [{ name: 'month', in: 'query', required: true, schema: { type: 'string', example: '2027-01' } }],
    } },
    '/scheduling/available-slots': {
      get: {
        ...secured('Свободные слоты только при наличии доступной уборщицы'),
        parameters: [query('date', '2026-09-25'), query('customerPackageId','uuid'),query('orderId','uuid'), query('addressId', 'uuid'), query('addonIds', 'uuid,uuid'), query('addonsDetailed','[{"id":"uuid","quantity":2}]')],
      },
    },
    '/cleaner/offers': { get: secured('Активные предложения уборщицы') },
    '/cleaner/offers/{id}/accept': { post: { ...secured('Принять предложение'), parameters: [path('id')] } },
    '/cleaner/offers/{id}/decline': { post: { ...secured('Отклонить предложение'), parameters: [path('id')] } },
    '/admin/otp-whatsapp/{action}': { post: { ...secured('Суперадмин управляет WhatsApp для кодов входа'), parameters: [path('action')], description:'status, qr, code (phone), cancel, enable, disable. QR и код доступны только инициатору.' } },
    '/admin/kaspi-cashier/{action}': { post: { ...secured('Суперадмин управляет кассой и доступом к прямым платежам на сайте'), parameters: [path('action')], description:'getStatus, startLogin, verifyLogin, selectOrganization, checkConnection, configure, disconnect. Код подтверждения и данные сессии банка не включаются в ответ.' } },
    '/kaspi-web/ready': { get: secured('Доступность прямой оплаты Kaspi для текущего клиента сайта') },
    '/kaspi-web/{id}/issue': { post: { ...secured('Создать ссылку или удалённый счёт по собственному платежу'), parameters: [path('id')] } },
    '/kaspi-web/{id}/status': { post: { ...secured('Проверить оплату своего счёта Kaspi и применить подтверждённый результат'), parameters: [path('id')] } },
    '/payments/methods': { get: { summary: 'Доступные способы оплаты', responses: okError() } },
    '/payments/my': { get: secured('Клиент: история своих платежей') },
    '/payments': { get: secured('Админ: платежи с данными клиента/заказа') },
    '/payouts': {
      get: secured('Уборщица: история заявок на выплаты'),
      post: { ...secured('Уборщица: создать заявку на выплату'), requestBody: jsonBody({ amount: 15000 }) },
    },
    '/admin/payouts': {
      post: { ...secured('Админ: создать выплату вручную'), requestBody: jsonBody({ cleanerId: 'uuid', amount: 15000 }) },
    },
    '/admin/payouts/{id}': {
      patch: {
        ...secured('Админ: изменить статус выплаты'),
        parameters: [path('id')],
        requestBody: jsonBody({ status: 'approved' }),
      },
    },
    '/payments/{id}/resume-purchase': { post: { ...secured('Заказчик: повторить оплату своей неоплаченной покупки пакета'), parameters: [path('id')] } },
    '/payments/{id}/cancel-purchase': { post: { ...secured('Заказчик: отменить неоплаченную покупку пакета и вернуть списанные бонусы'), parameters: [path('id')] } },
    '/payments/{id}/confirm': { post: { ...secured('Админ: подтвердить оплату'), parameters: [path('id')] } },
    '/payments/{id}/reject': { post: { ...secured('Админ: отклонить оплату'), parameters: [path('id')] } },
    '/payments/{id}/kaspi-invoice': {
      post: {
        ...secured('Клиент: отправить номер KASPI.KZ и запросить счёт по созданному платежу'),
        parameters: [path('id')],
        requestBody: jsonBody({ invoicePhone: '+77052597368' }),
      },
    },
    '/payments/{id}/bcc-session': {
      post: {
        ...secured('Клиент: открыть онлайн-оплату BCC/ePay по созданному платежу'),
        parameters: [path('id')],
      },
    },
    '/payments/{id}/status-check': { post: { ...secured('Админ: проверить статус BCC/ePay'), parameters: [path('id')] } },
    '/payments/{id}/refund': { post: { ...secured('Админ: вернуть оплату'), parameters: [path('id')] } },
    '/payments/bcc/connection-check': { post: secured('Админ: TRTYPE=800 проверка соединения BCC') },
    '/payments/kaspi/webhook': { post: { summary: 'Webhook Kaspi', requestBody: jsonBody({ status: 'paid', invoiceId: '...' }), responses: okError() } },
    '/payments/moon-ai/kaspi-status': {
      post: {
        summary: 'Webhook Moon AI: статус выставленного счёта Kaspi',
        description: 'Moon AI передаёт status, amount, phone, dateTime и paymentId из запроса счёта DomLY. Для старых интеграций paymentId необязателен. ID проверяется вместе с телефоном, суммой и временем; неверный ID не допускает подбора другого счёта. Единственное совпадение телефона/суммы/времени обрабатывается автоматически, неоднозначное — вручную. Статусы invoice_sent, paid, rejected, cancelled. Защита: Authorization: Bearer <MOON_AI_WEBHOOK_TOKEN> или X-MoonAI-Token.',
        requestBody: jsonBody({
          status: 'paid',
          amount: 11500,
          phone: '+77052597368',
          dateTime: '2026-09-29T12:30:00+05:00',
        }),
        responses: okError(),
      },
    },
    '/payments/bcc/webhook': { post: { summary: 'Webhook BCC/ePay', requestBody: jsonBody({ ORDER: '000123', RESPONSE: '00' }), responses: okError() } },
    '/notifications': {
      get: secured('Уведомления пользователя'),
      post: { ...secured('Создать уведомление пользователю/роли'), requestBody: jsonBody({ userId: 'uuid', titleRu: 'Уведомление', bodyRu: 'Текст' }) },
    },
    '/notifications/page': { get: { ...secured('История уведомлений: первые limit записей, непрочитанные сначала; ответ data: {items, total}'), parameters: [{name: 'limit', in: 'query', required: false, schema: {type: 'integer', minimum: 1, maximum: 2147483647, default: 50}}] } },
    '/notifications/unread-count': { get: secured('Количество непрочитанных уведомлений') },
    '/notifications/{id}/read': { post: { ...secured('Отметить уведомление прочитанным'), parameters: [path('id')] } },
    '/notifications/read-all': { post: secured('Отметить все уведомления прочитанными') },
    '/admin/payment-history': { get: { ...secured('Платежи: фильтрация всей истории, счётчики вкладок и первые limit записей; data: {items,total,counts}'), parameters: [query('tab','waiting'),query('limit','50'),query('search',''),query('dateFrom','2026-01-01'),query('dateTo','2026-12-31'),query('sort','desc')] } },
    '/admin/notifications': {
      get: secured('Админ: список уведомлений админки с персональным read/unread для текущего админа'),
      post: { ...secured('Админ: отправить уведомление пользователю или роли'), requestBody: jsonBody({ role: 'admin', titleRu: 'Платёж', bodyRu: 'Новая заявка на оплату', targetType: 'payments', targetId: 'uuid' }) },
    },
    '/admin/integrations/wapi/test-otp': {
      post: { ...secured('Админ: отправить тестовый OTP через WAPI'), requestBody: jsonBody({ phone: '+77052597368', code: '123456' }) },
    },
    '/chats': {
      get: secured('Список чатов пользователя или все чаты для админа'),
      post: {
        ...secured('Создать или получить чат заказа/жалобы'),
        requestBody: jsonBody({ type: 'order', orderId: 'uuid', complaintId: null, participantIds: ['uuid'] }),
      },
    },
    '/chats/{id}/messages': {
      get: { ...secured('Сообщения чата'), parameters: [path('id')] },
      post: {
        ...secured('Отправить сообщение в чат'),
        parameters: [path('id')],
        requestBody: jsonBody({ messageRu: 'Здравствуйте', messageKk: 'Сәлеметсіз бе' }),
      },
    },
    '/chats/{id}/read': {
      post: { ...secured('Отметить чат прочитанным'), parameters: [path('id')] },
    },
    '/complaints': {
      get: secured('Список жалоб пользователя или админа'),
      post: {
        ...secured('Создать жалобу'),
        requestBody: jsonBody({ orderId: 'uuid', text: 'Описание проблемы', photoUrls: [] }),
      },
    },
    '/quality': {get:secured('Контроль качества'),post:secured('Подтверждение условий и приёмка')},
    '/reviews': {
      get: secured('Список отзывов пользователя или админа'),
      post: {
        ...secured('Участник завершённого заказа: оценить другую сторону и пересчитать её рейтинг'),
        requestBody: jsonBody({ orderId: 'uuid', cleanerId: 'uuid', rating: 5, text: 'Хорошо' }),
      },
    },
    '/quality-checks': {
      post: {
        ...secured('Отправить площадь и документ на проверку'),
        requestBody: multipartBody({ document: 'binary', addressId: 'uuid', requestedArea: '75' }),
      },
    },
    '/quality-checks/from-file': {
      post: {
        ...secured('Создать проверку площади по уже загруженному файлу'),
        requestBody: jsonBody({ addressId: 'uuid', requestedArea: 75, fileUrl: 'https://files.domly.kz/plan.jpg' }),
      },
    },
    '/admin/users/{id}': {
      patch: {
        ...secured('Админ: обновить профиль, статус, язык или рейтинг пользователя'),
        parameters: [path('id')],
        requestBody: jsonBody({ fullName: 'Иван Иванов', status: 'approved', rating: 5, isPhoneVerified: true }),
      },
    },
    '/admin/users/{id}/confirm-area': {
      post: {
        ...secured('Админ: подтвердить площадь пользователя и создать перерасчёт'),
        parameters: [path('id')],
        requestBody: jsonBody({ area: 80, createPayment: true }),
      },
    },
    '/admin/users/{id}/bonus-adjustment': {
      post: {
        ...secured('Админ: ручная корректировка бонусов пользователя'),
        parameters: [path('id')],
        requestBody: jsonBody({ amount: 2000, reasonRu: 'Бонус за подтверждение площади', reasonKk: 'Ауданды растау бонусы' }),
      },
    },
    '/admin/cleaners': {
      post: {
        ...secured('Админ: создать уборщицу'),
        requestBody: jsonBody({ phone: '+77001112233', fullName: 'Айгуль', city: 'Астана', monthlyAreaLimit: 220, dailyWorkLimitMinutes: 540 }),
      },
    },
    '/admin/cleaners/{id}': {
      patch: {
        ...secured('Админ: обновить профиль уборщицы, лимиты и звук'),
        parameters: [path('id')],
        requestBody: jsonBody({ fullName: 'Айгуль', status: 'approved', monthlyAreaLimit: 220, soundEnabled: true, soundVolume: 80, soundKey: 'system' }),
      },
      delete: {
        ...secured('Админ: деактивировать уборщицу без удаления истории'),
        parameters: [path('id')],
      },
    },
    '/admin/settings': {
      get: secured('Админ: список backend-настроек'),
      post: {
        ...secured('Админ: сохранить одну или несколько backend-настроек'),
        requestBody: jsonBody({
          key: 'allowCustomTime',
          value: false,
          settings: {
            allowCustomTime: false,
            minBookingDate: '2026-09-02',
            enabledLanguages: ['ru', 'kk'],
            translationMode: { liveSwitch: true, adminEditable: true, fallbackLanguage: 'ru', dynamicDataLocales: true },
            addressSearch: { primaryProvider: 'osm', fallbackProvider: 'yandex', fallbackOnlyOnEmptyOrError: true, radiusKm: 50, limit: 10 },
            assignmentRules: { requireAvailableCleanerForSlot: true, preventTimeOverlap: true, reassignOnCleanerConflict: true },
            orderRules: { cancelRefundsBonuses: true, cancelRemovesPaidAddons: true, hideCleanerEarningsFromCleanerApp: true },
            adminNotificationRules: { enabled: true, events: ['new_user', 'new_order', 'new_payment'], deepLinks: true },
          },
        }),
      },
    },
    '/admin/settings/meta': {
      get: secured('Админ: схема backend-driven настроек для построения формы без обновления админки'),
    },
    '/admin/integrations/status': { get: secured('Админ: smoke-status WAPI, FCM, MinIO, backup, платежей и геопоиска') },
    '/admin/translations': {
      get: secured('Админ: словарь переводов с фильтрами'),
      post: { ...secured('Админ: сохранить перевод'), requestBody: jsonBody({ key: 'home.title', ru: 'Главная', kk: 'Басты бет', namespace: 'app' }) },
    },
    '/admin/translations/stats': { get: secured('Админ: статистика переводов RU/KK') },
    '/admin/translations/bulk': {
      post: {
        ...secured('Админ: массово сохранить переводы'),
        requestBody: jsonBody({ items: [{ key: 'home.title', ru: 'Главная', kk: 'Басты бет', namespace: 'app' }] }),
      },
    },
    '/admin/translations/sync-defaults': {
      post: {
        ...secured('Админ: добавить дефолтные строки перевода без обновления приложения'),
        requestBody: jsonBody({ overwrite: false }),
      },
    },
    '/admin/{section}': {
      get: {
        ...secured('Админ: общий список раздела с фильтрами'),
        parameters: [path('section'), query('status', 'paid'), query('dateFrom', '2026-09-01'), query('dateTo', '2026-09-30'), query('search', 'Дмитрий')],
      },
    },
    '/admin/audit': {
      get: {
        ...secured('Админ: аудит действий с данными актора'),
        parameters: [query('dateFrom', '2026-09-01'), query('dateTo', '2026-09-30'), query('search', 'payment.confirmed')],
      },
      post: {
        ...secured('Админ: записать аудит действия'),
        requestBody: jsonBody({ action: 'payment.confirmed', entityType: 'payment', entityId: 'uuid', metadata: {} }),
      },
    },
    '/admin/users/{id}/purchases': {get: {...secured('Полная история пакетов, оплат и уборок клиента, включая удалённых'),parameters:[path('id')]}},
    '/admin/packagePurchases/{id}/details': { get: { ...secured('Админ: детали покупки пакета и история платежей'), parameters: [path('id')] } },
    '/admin/users/{id}/restore': { post: { ...secured('Админ: восстановить удалённый аккаунт в течение 30 дней без изменения пакетов и платежей'), parameters: [path('id')] } },
    '/admin/orders/{id}/details': { get: { ...secured('Админ: детали заказа, клиент, уборщица, допы, платежи'), parameters: [path('id')] } },
    '/admin/orders/{id}': {
      patch: {
        ...secured('Админ: изменить статус заказа или назначение'),
        parameters: [path('id')],
        requestBody: jsonBody({ status: 'assigned', cleanerId: 'uuid' }),
      },
    },
    '/admin/orders/{id}/special-status': {
      patch: {
        ...secured('Админ: выставить статус спецзаказа'),
        parameters: [path('id')],
        requestBody: jsonBody({ status: 'confirmed' }),
      },
    },
    '/admin/orders/{id}/assign-cleaner': {
      post: {
        ...secured('Админ: назначить свободную уборщицу на заказ'),
        parameters: [path('id')],
        requestBody: jsonBody({ cleanerId: 'uuid' }),
      },
    },
    '/admin/payments/{id}/details': { get: { ...secured('Админ: детали платежа, события webhook/status/refund'), parameters: [path('id')] } },
    '/admin/cleaners/{id}/details': { get: { ...secured('Админ: карточка уборщицы, районы, заказы, выплаты'), parameters: [path('id')] } },
    '/admin/cleaners/{id}/verification': {
      patch: {
        ...secured('Админ: подтвердить/отклонить уборщицу'),
        parameters: [path('id')],
        requestBody: jsonBody({ status: 'approved', comment: 'OK' }),
      },
    },
    '/admin/cleaners/{id}/zones': {
      put: {
        ...secured('Админ: заменить зоны уборщицы'),
        parameters: [path('id')],
        requestBody: jsonBody({ zoneIds: ['uuid'] }),
      },
    },
    '/admin/quality-checks/{id}/details': { get: { ...secured('Админ: детали проверки площади с клиентом, адресом, заказами и платежами'), parameters: [path('id')] } },
    '/admin/quality-checks/{id}': {
      patch: {
        ...secured('Админ: обновить проверку площади'),
        parameters: [path('id')],
        requestBody: jsonBody({ status: 'reviewed', approvedArea: 80 }),
      },
    },
    '/admin/quality-checks/{id}/reject': {
      post: {
        ...secured('Админ: отклонить документ площади и уведомить клиента'),
        parameters: [path('id')], requestBody: jsonBody({reason: 'План нечитаемый, загрузите чёткое фото'}),
      },
    },
    '/admin/quality-checks/{id}/approve': {
      post: {
        ...secured('Админ: подтвердить площадь и создать перерасчёт при необходимости'),
        parameters: [path('id')],
        requestBody: jsonBody({ approvedArea: 80, recalculationAmount: 15200 }),
      },
    },
    '/admin/complaints/{id}/details': { get: { ...secured('Админ: детали жалобы с клиентом, уборщицей, заказом и чатом'), parameters: [path('id')] } },
    '/admin/complaints/{id}': {
      patch: {
        ...secured('Админ: изменить статус жалобы'),
        parameters: [path('id')],
        requestBody: jsonBody({ status: 'closed', resolution: 'Решено' }),
      },
    },
    '/admin/reviews/{id}/details': { get: { ...secured('Админ: детали отзыва с клиентом, уборщицей и историей отзывов'), parameters: [path('id')] } },
    '/admin/checklist-reports/{id}/details': { get: { ...secured('Админ: детали чек-листа с заказом, клиентом, уборщицей и пунктами'), parameters: [path('id')] } },
    '/admin/payouts/{id}/details': { get: { ...secured('Админ: детали выплаты с карточкой уборщицы и историей'), parameters: [path('id')] } },
    '/admin/preorders/start': { post: { ...secured('Админ: объявить старт и уведомить предзаписи'), requestBody: jsonBody({ startDate: '2026-09-25' }) } },
    '/admin/preorders/{id}': { patch: { ...secured('Админ: изменить статус предзаписи'), parameters: [path('id')], requestBody: jsonBody({ status: 'worked', adminComment: 'Клиент обработан' }) } },
    '/admin/catalog/packages': {
      post: { ...secured('Админ: создать пакет'), requestBody: jsonBody({ nameRu: '4 раза в месяц', cleaningCount: 4, basePrice: 36000 }) },
    },
    '/admin/catalog/packages/{id}': {
      patch: { ...secured('Админ: обновить пакет'), parameters: [path('id')], requestBody: jsonBody({ active: true, nameKk: 'Айына 4 рет' }) },
    },
    '/admin/catalog/addon-groups': {
      post: { ...secured('Админ: создать группу допов'), requestBody: jsonBody({ titleRu: 'Санузлы', titleKk: 'Сантораптар', sortOrder: 10 }) },
    },
    '/admin/catalog/addon-groups/{id}': {
      patch: { ...secured('Админ: обновить группу допов'), parameters: [path('id')], requestBody: jsonBody({ titleKk: 'Сантораптар', active: true }) },
    },
    '/admin/catalog/addons': {
      post: { ...secured('Админ: создать доп. услугу'), requestBody: jsonBody({ groupId: 'uuid', titleRu: 'Мытье окон', price: 3000, durationMinutes: 30 }) },
    },
    '/admin/catalog/addons/{id}': {
      delete: { ...secured('Админ: убрать доп. услугу из каталога с сохранением истории'), parameters: [path('id')] },
      patch: { ...secured('Админ: обновить доп. услугу'), parameters: [path('id')], requestBody: jsonBody({ price: 3500, hintRu: 'Описание' }) },
    },
    '/admin/service-zones': {
      post: { ...secured('Админ: создать район/зону'), requestBody: jsonBody({ city: 'Астана', nameRu: 'Астана', polygon: null }) },
    },
    '/admin/service-zones/{id}': {
      patch: { ...secured('Админ: обновить район/зону'), parameters: [path('id')], requestBody: jsonBody({ active: true }) },
    },
    '/admin/connected-houses': {
      post: { ...secured('Админ: добавить подключённый дом'), requestBody: jsonBody({ city: 'Астана', streetRu: 'Сыдық', houseNumber: '39' }) },
    },
    '/admin/connected-houses/{id}': {
      patch: { ...secured('Админ: обновить подключённый дом'), parameters: [path('id')], requestBody: jsonBody({ streetKk: 'Сыдық' }) },
    },
    '/admin/checklist-templates': {
      post: { ...secured('Админ: создать шаблон чек-листа'), requestBody: jsonBody({ packageId: 'uuid', titleRu: 'Основная уборка', titleKk: 'Негізгі жинау' }) },
    },
    '/admin/checklist-templates/{id}': {
      patch: { ...secured('Админ: обновить шаблон чек-листа'), parameters: [path('id')], requestBody: jsonBody({ active: true }) },
    },
    '/admin/checklist-templates/{id}/items': {
      post: { ...secured('Админ: добавить пункт чек-листа'), parameters: [path('id')], requestBody: jsonBody({ titleRu: 'Протереть пыль', titleKk: 'Шаңды сүрту', sortOrder: 10 }) },
    },
    '/admin/checklist-template-items/{id}': {
      patch: { ...secured('Админ: обновить пункт чек-листа'), parameters: [path('id')], requestBody: jsonBody({ checkedByDefault: false, active: true }) },
    },
    '/admin/banners': {
      post: { ...secured('Админ: создать баннер'), requestBody: jsonBody({ placement: 'home_top', imageUrl: 'https://...', titleRu: 'Акция' }) },
    },
    '/admin/banners/{id}': {
      delete: { ...secured('Админ: удалить баннер'), parameters: [path('id')] },
      patch: { ...secured('Админ: обновить баннер'), parameters: [path('id')], requestBody: jsonBody({ descriptionRu: 'Описание' }) },
    },
    '/admin/promotions': {
      post: { ...secured('Админ: создать акцию'), requestBody: jsonBody({ titleRu: 'Кэшбэк', rewardType: 'percent', rewardValue: 50 }) },
    },
    '/admin/promotions/{id}': {
      delete: { ...secured('Админ: архивировать акцию без удаления истории начислений'), parameters: [path('id')] },
      patch: { ...secured('Админ: обновить акцию'), parameters: [path('id')], requestBody: jsonBody({ oncePerCustomer: true }) },
    },
    '/admin/content-pages': {
      post: { ...secured('Админ: создать страницу политики/оферты'), requestBody: jsonBody({ slug: 'privacy', titleRu: 'Политика', bodyRu: '...' }) },
    },
    '/admin/content-pages/{slug}': {
      patch: { ...secured('Админ: обновить страницу политики/оферты'), parameters: [path('slug')], requestBody: jsonBody({ bodyKk: '...' }) },
    },
    '/admin/{section}/{id}/active': {
      patch: {
        ...secured('Админ: включить/отключить справочник без удаления'),
        parameters: [path('section'), path('id')],
        requestBody: jsonBody({ active: false }),
      },
    },
    '/content-pages': { get: { summary: 'Публичный список инфо-страниц', responses: okError() } },
    '/content-pages/{slug}': { get: { summary: 'Публичная оферта/политика/инфо-страница', parameters: [path('slug')], responses: okError() } },
    '/training/video-views': {
      get: { ...secured('Мои просмотренные обучающие видео') },
    },
    '/training/videos/{id}/viewed': {
      post: {
        ...secured('Отметить обучающее видео просмотренным'),
        parameters: [path('id')],
        requestBody: jsonBody({ audienceType: 'customer', completed: true, lastProgressSeconds: 120 }),
      },
    },
  },
};

function secured(summary: string) {
  return { summary, security: [{ bearerAuth: [] }], responses: okError() };
}

function okError() {
  return {
    200: { description: 'OK', content: { 'application/json': { schema: { $ref: '#/components/schemas/Success' } } } },
    400: { description: 'Ошибка запроса', content: { 'application/json': { schema: { $ref: '#/components/schemas/Error' } } } },
    401: { description: 'Нужна авторизация', content: { 'application/json': { schema: { $ref: '#/components/schemas/Error' } } } },
  };
}

function jsonBody(example: unknown) {
  return {
    required: true,
    content: { 'application/json': { schema: { type: 'object' }, example } },
  };
}

function multipartBody(example: unknown) {
  return {
    required: true,
    content: { 'multipart/form-data': { schema: { type: 'object' }, example } },
  };
}

function query(name: string, example: string) {
  return { name, in: 'query', required: false, schema: { type: 'string', example } };
}

function path(name: string) {
  return { name, in: 'path', required: true, schema: { type: 'string' } };
}

// Application assistant endpoints. Provider secrets are server-side only.
for (const [route, methods] of Object.entries({
  '/assistant/chat': ['post'],
  '/assistant/guest-session': ['post'],
  '/assistant/guest/messages': ['get','post'],
  '/assistant/guest/device-token': ['post'],
  '/assistant/guest/bind': ['post'],
  '/integrations/moon-ai/messages': ['post'],
})) {
  const entry:Record<string,unknown>={};
  for(const method of methods)entry[method]={tags:['Assistant'],summary:'DomLY assistant / Moon AI integration',responses:{'200':{description:'Accepted'},'401':{description:'Unauthorized'},'503':{description:'Integration not configured'}}};
  (openApiSpec.paths as Record<string,unknown>)[route]=entry;
}
