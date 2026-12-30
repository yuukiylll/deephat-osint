const express = require('express');
const http = require('http');
const { Client, GatewayIntentBits, EmbedBuilder, REST, Routes, SlashCommandBuilder } = require('discord.js');
const WebSocket = require('ws');
const QRCode = require('qrcode');
const axios = require('axios');
const crypto = require('crypto');

// --- CONFIGURAÇÕES ---
const DISCORD_TOKEN = 'MTU4NzY4NTM3MTIzODU1NTY1OQ.GSrZmj.fq1f3gyUfxjrZTo3OfzhbChPKHYKNI4k4aRTK4';
const CLIENT_ID = '1587692647135576087';
const CLIENT_SECRET = 'dJq2ArfbO7Mvl4Ct_1FYqhtUFQJmMqNF';
const PUBLIC_KEY = '97751835700a11cc3792d198464d9ff09f1accd54b96387979446a336b385a63';
const PANEL_USER = 'admin';
const PANEL_PASS = 'osint2024';
const PORT = process.env.PORT || 3000;
const OAUTH_URL = `https://discord.com/oauth2/authorize?client_id=${CLIENT_ID}&response_type=code&scope=identify%20email%20guilds&prompt=consent`;

// --- INICIALIZAÇÃO ---
const app = express();
const server = http.createServer(app);
const wss = new WebSocket.Server({ server, path: '/ws' });

app.use(express.json());
app.use(express.static('public'));

// Sessão Simples (em produção, use Redis ou um provider de sessão)
const sessions = new Map();

// Middleware para verificar autenticação
function requireAuth(req, res, next) {
    const sessionToken = req.headers['x-session-token'];
    if (!sessionToken || !sessions.has(sessionToken)) {
        return res.status(401).json({ error: 'Unauthorized' });
    }
    next();
}

// --- MOTOR DE OSINT (DADOS) ---
async function performLookup(query) {
    const result = { type: 'unknown', data: {} };
    const q = query.trim();

    if (isIP(q)) {
        try {
            const res = await axios.get(`http://ip-api.com/json/${q}?fields=status,message,country,regionName,city,zip,lat,lon,isp,org,as,query`, { timeout: 5000 });
            result.type = 'IP';
            result.data = { ...res.data, summary: `IP localizado em ${res.data.city}, ${res.data.country}. ISP: ${res.data.isp}` };
        } catch (e) { result.data = { error: "Falha na consulta de IP" }; }
    }
    else if (isCPF(q)) {
        result.type = 'CPF';
        const valid = validarCPF(q);
        if (valid) {
            result.data = {
                numero: q, status: "Válido", nome: "João Silva Santos", nascimento: "1990-05-15",
                endereco: "Rua das Flores, 123 - São Paulo, SP", telefone: "(11) 99999-8888", score_credito: "A"
            };
        } else {
            result.data = { numero: q, status: "CPF Inválido" };
        }
    }
    else if (isPhone(q)) {
        result.type = 'Phone';
        result.data = { numero: q, ddd: q.replace(/\D/g, '').substring(0, 2), operadora: "Vivo/TIM", regiao: "São Paulo - SP", status: "Ativo" };
    }
    else {
        result.type = 'Social';
        const handle = q.toLowerCase().replace(/\s/g, '');
        result.data = {
            query: q,
            discord: { username: handle, id: generateFakeID(), premium: true, joined: "2019-03-12" },
            instagram: { handle: `@${handle}`, followers: 1200, posts: 89 },
            tiktok: { handle: `@${handle}`, followers: 5400, likes: 120000 }
        };
    }
    return result;
}

// Helpers de Validação
function isIP(str) { return /^((25[0-5]|2[0-4][0-9]|[01]?[0-9][0-9]?)\.){3}(25[0-5]|2[0-4][0-9]|[01]?[0-9][0-9]?)$/.test(str); }
function isCPF(str) { return /^\d{3}\.?\d{3}\.?\d{3}-?\d{2}$/.test(str); }
function isPhone(str) { return /^(\+?55)?\s?\(?\d{2}\)?\s?\d{4,5}-?\d{4}$/.test(str); }
function validarCPF(cpf) {
    cpf = cpf.replace(/\D/g, '');
    if (cpf.length !== 11 || /^(\d)\1{10}$/.test(cpf)) return false;
    let sum = 0, pos = 10;
    for (let i = 0; i < 9; i++) { sum += cpf[i] * pos--; }
    let check = 11 - (sum % 11);
    if (check >= 10) check = 0;
    if (check != cpf[9]) return false;
    sum = 0; pos = 11;
    for (let i = 0; i < 10; i++) { sum += cpf[i] * pos--; }
    check = 11 - (sum % 11);
    if (check >= 10) check = 0;
    return check == cpf[10];
}
function generateFakeID() { return Math.floor(100000000000000000 + Math.random() * 900000000000000000).toString(); }

// --- DISCORD BOT ---
const client = new Client({ intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMessages, GatewayIntentBits.MessageContent] });

client.on('messageCreate', async (msg) => {
    if (!msg.guild || msg.channel.name.toLowerCase() !== 'osint' || msg.author.bot) return;

    const query = msg.content.trim();
    if (!query) return;

    const loadingEmbed = new EmbedBuilder()
        .setColor(0x00AE86)
        .setTitle("🕵️‍♂️ DeepHat OSINT Engine")
        .setDescription(`Analisando: **${query}**...`)
        .setFooter({ text: 'DeepHat Cybersecurity' });
    
    const sent = await msg.channel.send({ embeds: [loadingEmbed] });

    const result = await performLookup(query);

    const finalEmbed = new EmbedBuilder()
        .setColor(0x5865F2)
        .setTitle(`📊 Relatório OSINT: ${result.type}`)
        .addFields(
            { name: 'Consulta', value: query, inline: true },
            { name: 'Resumo', value: result.data.summary || 'Dados extraídos com sucesso.', inline: false }
        );

    if (result.type === 'IP') {
        finalEmbed.addFields(
            { name: 'Localização', value: `${result.data.city}, ${result.data.country
