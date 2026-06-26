const { Telegraf } = require('telegraf');
require('dotenv').config();

const token = process.env.BOT_TOKEN;

if (!token || token === 'your_bot_token_here') {
    console.log('❌ Error: BOT_TOKEN is not set in .env file');
    console.log('Please add your Telegram Bot Token to backend/.env');
    process.exit(1);
}

const bot = new Telegraf(token);

bot.start((ctx) => {
    ctx.reply('✅ Bot is working! Your token is valid.');
});

bot.launch()
    .then(() => {
        console.log('✅ Bot started successfully!');
        console.log('Send /start to your bot to test it.');
    })
    .catch((err) => {
        console.error('❌ Failed to start bot:', err.message);
    });

process.once('SIGINT', () => bot.stop('SIGINT'));
process.once('SIGTERM', () => bot.stop('SIGTERM'));
