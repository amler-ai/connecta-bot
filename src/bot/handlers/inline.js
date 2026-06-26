// backend/src/bot/handlers/inline.js
const { Composer } = require('telegraf');
const keyboard = require('../keyboard');
const MobiMatterService = require('../services/mobimatter');
const UserService = require('../services/user');
const { getFlagEmoji } = require('../helpers');

const composer = new Composer();

composer.on('inline_query', async (ctx) => {
  const query = ctx.inlineQuery.query.trim().toLowerCase();
  const userId = ctx.from.id;
  const botUsername = ctx.botInfo?.username || 'ConnectaBot';

  try {
    if (!query) {
      return await ctx.answerInlineQuery([
        {
          type: 'article',
          id: 'welcome',
          title: '🌍 Поиск eSIM по странам',
          description: 'Введите название страны или региона',
          input_message_content: {
            message_text: 
              '🌐 <b>Connecta — eSIM для путешествий</b>\n\n' +
              'Введите название страны или региона, чтобы найти тарифы.\n\n' +
              '📌 <b>Примеры запросов:</b>\n' +
              '• Турция\n' +
              '• Европа\n' +
              '• Global\n' +
              '• USA\n' +
              '• 10 ГБ\n\n' +
              '💡 <b>Совет:</b> Чем точнее запрос, тем лучше результаты!\n\n' +
              '⬆️ Нажмите на результат, чтобы поделиться в чате',
            parse_mode: 'HTML'
          },
          ...keyboard.makeKeyboard([
            [keyboard.btn('Открыть бота', null, { url: `https://t.me/${botUsername}`, style: 'primary', customEmoji: keyboard.EMOJI.TARIFF_ADD })]
          ])
        }
      ]);
    }

    const products = await MobiMatterService.getBotProducts();
    
    const results = products.filter(p => {
      const title = p.productTitle?.toLowerCase() || '';
      const countries = (p.countryList || []).map(c => c.toLowerCase());
      const provider = p.providerName?.toLowerCase() || '';
      const dataLimit = p.dataLimit || '';
      const category = p.productCategory?.toLowerCase() || '';
      
      const matchTitle = title.includes(query);
      const matchCountry = countries.some(c => c.includes(query) || query.includes(c));
      const matchProvider = provider.includes(query);
      const matchData = dataLimit.includes(query) || `${dataLimit}гб`.includes(query);
      const matchCategory = category.includes(query);
      
      return matchTitle || matchCountry || matchProvider || matchData || matchCategory;
    });

    if (results.length === 0) {
      const suggestions = ['Турция', 'Европа', 'Global', 'USA', '10 ГБ', '5 ГБ'];
      const suggestionText = suggestions.map(s => `• ${s}`).join('\n');
      
      return await ctx.answerInlineQuery([
        {
          type: 'article',
          id: 'no_results',
          title: '❌ Тарифы не найдены',
          description: `По запросу "${query}" ничего не найдено`,
          input_message_content: {
            message_text: 
              `❌ <b>По запросу "${query}" тарифы не найдены</b>\n\n` +
              `💡 <b>Попробуйте другие запросы:</b>\n${suggestionText}\n\n` +
              `🌍 Или откройте бота для просмотра всех тарифов:`,
            parse_mode: 'HTML'
          },
          ...keyboard.makeKeyboard([
            [keyboard.btn('Все тарифы в боте', null, { url: `https://t.me/${botUsername}`, style: 'primary', customEmoji: keyboard.EMOJI.SIM_NORMAL })]
          ])
        }
      ]);
    }

    const rate = parseInt(process.env.EXCHANGE_RATE) || 92;
    const inlineResults = results.slice(0, 30).map((p, index) => {
      const price = Math.round(p.retailPrice * rate);
      const dataLimit = p.dataLimit || '0';
      const countryList = p.countryList || ['Global'];
      const countriesStr = countryList.join(', ');
      const flagEmoji = countryList.length === 1 ? getFlagEmoji(countryList[0]) : '🌍';
      
      const resultId = p.productId || `result_${Date.now()}_${index}`;
      
      return {
        type: 'article',
        id: resultId,
        title: `${flagEmoji} ${countriesStr.length > 20 ? countriesStr.substring(0, 18) + '…' : countriesStr}`,
        description: `${dataLimit} ГБ — ${price} ₽ • ${p.providerName || 'Connecta'}`,
        thumb_url: null,
        input_message_content: {
          message_text: 
            `${flagEmoji} <b>${p.productTitle || dataLimit + ' ГБ'}</b>\n\n` +
            `📊 <b>Объём:</b> ${dataLimit} ГБ\n` +
            `💰 <b>Цена:</b> ${price} ₽\n` +
            `🌍 <b>Страны:</b> ${countriesStr}\n` +
            `📡 <b>Провайдер:</b> ${p.providerName || 'Connecta'}\n` +
            `📂 <b>Категория:</b> ${p.productCategory || 'eSIM'}\n\n` +
            `⬇️ <b>Нажмите кнопку ниже, чтобы оформить</b>`,
          parse_mode: 'HTML'
        },
        ...keyboard.makeKeyboard([
          [keyboard.btn(`Оформить ${dataLimit} ГБ за ${price} ₽`, null, { url: `https://t.me/${botUsername}?start=product_${p.productId}`, style: 'primary', customEmoji: keyboard.EMOJI.TARIFF_ADD })],
          [keyboard.btn('Поделиться в чате', null, { switch_inline_query_current_chat: `🌐 ${dataLimit} ГБ eSIM — ${price} ₽\nСтраны: ${countriesStr}\n\nhttps://t.me/${botUsername}?start=product_${p.productId}`, style: 'default', customEmoji: keyboard.EMOJI.FORWARD_2 })]
        ])
      };
    });

    if (results.length > 30) {
      inlineResults.push({
        type: 'article',
        id: 'view_all',
        title: `📋 Показать все ${results.length} тарифов`,
        description: `Найдено ${results.length} тарифов по запросу "${query}"`,
        input_message_content: {
          message_text: 
            `📋 <b>Найдено ${results.length} тарифов</b>\n\n` +
            `По запросу "${query}" найдено ${results.length} тарифов.\n\n` +
            `Откройте бота, чтобы увидеть все варианты и оформить покупку:`,
          parse_mode: 'HTML'
        },
        ...keyboard.makeKeyboard([
          [keyboard.btn('Открыть все тарифы', null, { url: `https://t.me/${botUsername}`, style: 'primary', customEmoji: keyboard.EMOJI.SIM_NORMAL })]
        ])
      });
    }

    await ctx.answerInlineQuery(inlineResults, {
      cache_time: 60,
      is_personal: true,
      switch_pm_text: '🌍 Открыть бота',
      switch_pm_parameter: 'inline_search'
    });

  } catch (error) {
    console.error('Inline query error:', error);
    try {
      await ctx.answerInlineQuery([
        {
          type: 'article',
          id: 'error',
          title: '⚠️ Ошибка поиска',
          description: 'Попробуйте позже или откройте бота',
          input_message_content: {
            message_text: 
              '⚠️ <b>Произошла ошибка при поиске</b>\n\n' +
              'Попробуйте позже или откройте бота для выбора тарифа:\n\n' +
              'https://t.me/' + botUsername,
            parse_mode: 'HTML'
          },
          ...keyboard.makeKeyboard([
            [keyboard.btn('Перейти в бота', null, { url: `https://t.me/${botUsername}`, style: 'primary', customEmoji: keyboard.EMOJI.ERROR })]
          ])
        }
      ]);
    } catch (e) {
      console.error('Failed to send error inline result:', e);
    }
  }
});

module.exports = composer;