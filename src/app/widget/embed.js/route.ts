// Public widget embed endpoint.
// Businesses paste: <script src="https://yourdomain.com/widget/embed.js?chatbot_id=BOT_ID"></script>
// Features: proactive pop-up greetings using personalized AI name, auto-nudge after inactivity,
// branded Shadow DOM widget, session persistence.

import { NextRequest } from "next/server"
import { db } from "@/lib/db"

export async function GET(req: NextRequest) {
  const chatbotId = req.nextUrl.searchParams.get("chatbot_id") || req.nextUrl.searchParams.get("chatbotId")
  if (!chatbotId) {
    return new Response("// Missing chatbot_id parameter", {
      headers: { "Content-Type": "application/javascript" },
      status: 400,
    })
  }

  // Verify chatbot exists and is active
  const chatbot = await db.chatbot.findUnique({
    where: { id: chatbotId },
    select: { id: true, isActive: true, tenant: { select: { status: true, subscription: { select: { status: true } } } } },
  })

  if (!chatbot || !chatbot.isActive) {
    return new Response("// Chatbot not available", {
      headers: { "Content-Type": "application/javascript" },
      status: 404,
    })
  }

  const origin = new URL(req.url).origin
  const script = `(function(){
  if (window.__MINDSTACK_WIDGET_${chatbotId}) return;
  window.__MINDSTACK_WIDGET_${chatbotId} = true;

  var BOT_ID = ${JSON.stringify(chatbotId)};
  var API_BASE = ${JSON.stringify(origin)};
  var SESSION_ID = localStorage.getItem('ms_session_' + BOT_ID) || (Date.now().toString(36) + Math.random().toString(36).substr(2));
  localStorage.setItem('ms_session_' + BOT_ID, SESSION_ID);

  // Create host element
  var host = document.createElement('div');
  host.id = 'mindstack-widget-host';
  host.style.cssText = 'position:fixed;bottom:20px;right:20px;z-index:2147483647;font-family:-apple-system,BlinkMacSystemFont,Segoe UI,Roboto,sans-serif;';
  document.body.appendChild(host);
  var shadow = host.attachShadow({mode: 'open'});

  var style = document.createElement('style');
  style.textContent = ''
    + '.ms-launcher{position:fixed;bottom:20px;right:20px;width:60px;height:60px;border-radius:50%;border:none;cursor:pointer;box-shadow:0 4px 20px rgba(0,0,0,0.25);display:flex;align-items:center;justify-content:center;color:#fff;transition:transform 0.3s,box-shadow 0.3s;animation:ms-pulse-ring 2s infinite;}'
    + '.ms-launcher:hover{transform:scale(1.08);box-shadow:0 6px 30px rgba(0,0,0,0.3);}'
    + '.ms-launcher svg{width:28px;height:28px;}'
    + '@keyframes ms-pulse-ring{0%{box-shadow:0 4px 20px rgba(0,0,0,0.25),0 0 0 0 rgba(11,79,79,0.5);}70%{box-shadow:0 4px 20px rgba(0,0,0,0.25),0 0 0 15px rgba(11,79,79,0);}100%{box-shadow:0 4px 20px rgba(0,0,0,0.25),0 0 0 0 rgba(11,79,79,0);}}'
    + '.ms-popup{position:fixed;bottom:90px;right:20px;max-width:280px;background:#fff;border-radius:14px 14px 4px 14px;box-shadow:0 4px 20px rgba(0,0,0,0.15);padding:12px 16px;font-size:14px;color:#1a1a18;cursor:pointer;display:none;animation:ms-slide-in 0.4s ease-out;border:1px solid #e5e7eb;}'
    + '.ms-popup.show{display:block;}'
    + '.ms-popup-arrow{position:absolute;bottom:-8px;right:18px;width:0;height:0;border-left:8px solid transparent;border-right:8px solid transparent;border-top:8px solid #fff;}'
    + '.ms-popup-close{position:absolute;top:6px;right:8px;background:none;border:none;color:#9ca3af;cursor:pointer;font-size:16px;padding:2px 4px;}'
    + '.ms-popup-name{font-weight:600;margin-bottom:2px;color:#0B4F4F;}'
    + '@keyframes ms-slide-in{from{opacity:0;transform:translateY(10px);}to{opacity:1;transform:translateY(0);}}'
    + '.ms-window{position:fixed;bottom:90px;right:20px;width:calc(100vw - 40px);max-width:380px;height:560px;max-height:80vh;background:#fff;border-radius:16px;box-shadow:0 8px 40px rgba(0,0,0,0.2);display:none;flex-direction:column;overflow:hidden;animation:ms-window-in 0.3s ease-out;}'
    + '.ms-window.open{display:flex;}'
    + '@keyframes ms-window-in{from{opacity:0;transform:translateY(20px) scale(0.95);}to{opacity:1;transform:translateY(0) scale(1);}}'
    + '.ms-header{padding:14px 16px;color:#fff;display:flex;align-items:center;gap:10px;}'
    + '.ms-avatar{width:36px;height:36px;border-radius:50%;background:rgba(255,255,255,0.25);display:flex;align-items:center;justify-content:center;font-weight:bold;font-size:14px;flex-shrink:0;}'
    + '.ms-header-info{flex:1;min-width:0;}'
    + '.ms-name{font-size:14px;font-weight:600;}'
    + '.ms-status{font-size:11px;opacity:0.85;display:flex;align-items:center;gap:4px;}'
    + '.ms-dot{width:6px;height:6px;border-radius:50%;background:#86efac;animation:ms-blink 2s infinite;}'
    + '@keyframes ms-blink{0%,100%{opacity:1;}50%{opacity:0.4;}}'
    + '.ms-close{background:none;border:none;color:#fff;cursor:pointer;padding:4px;opacity:0.8;}'
    + '.ms-close:hover{opacity:1;}'
    + '.ms-messages{flex:1;overflow-y:auto;padding:14px;background:#f9fafb;}'
    + '.ms-msg{display:flex;margin-bottom:10px;}'
    + '.ms-msg.user{justify-content:flex-end;}'
    + '.ms-bubble{max-width:80%;padding:8px 12px;border-radius:14px;font-size:14px;line-height:1.4;word-wrap:break-word;}'
    + '.ms-msg.user .ms-bubble{background:#1a1a18;color:#fff;border-bottom-right-radius:4px;}'
    + '.ms-msg.bot .ms-bubble{background:#fff;border:1px solid #e5e7eb;border-bottom-left-radius:4px;color:#1a1a18;}'
    + '.ms-msg.bot .ms-bubble.greeting{background:' + '#0B4F4F20' + ';border-color:#0B4F4F40;}'
    + '.ms-input-area{padding:10px;border-top:1px solid #e5e7eb;background:#fff;display:flex;gap:8px;}'
    + '.ms-input{flex:1;border:1px solid #d1d5db;border-radius:20px;padding:8px 14px;font-size:14px;outline:none;}'
    + '.ms-input:focus{border-color:#0B4F4F;}'
    + '.ms-send{width:36px;height:36px;border-radius:50%;border:none;color:#fff;cursor:pointer;display:flex;align-items:center;justify-content:center;flex-shrink:0;}'
    + '.ms-send:disabled{opacity:0.5;cursor:not-allowed;}'
    + '.ms-send svg{width:16px;height:16px;}'
    + '.ms-typing{display:flex;gap:3px;padding:8px 12px;}'
    + '.ms-typing span{width:6px;height:6px;border-radius:50%;background:#9ca3af;animation:ms-bounce 1.4s infinite;}'
    + '.ms-typing span:nth-child(2){animation-delay:0.2s;}'
    + '.ms-typing span:nth-child(3){animation-delay:0.4s;}'
    + '@keyframes ms-bounce{0%,60%,100%{transform:translateY(0);opacity:0.4;}30%{transform:translateY(-6px);opacity:1;}}'
    + '.ms-powered{padding:6px;text-align:center;font-size:10px;color:#9ca3af;background:#fff;border-top:1px solid #f3f4f6;}';
  shadow.appendChild(style);

  // Popup bubble (proactive greeting)
  var popup = document.createElement('div');
  popup.className = 'ms-popup';
  popup.innerHTML = '<button class="ms-popup-close" id="ms-popup-close">x</button><div class="ms-popup-name" id="ms-popup-name"></div><div id="ms-popup-text"></div><div class="ms-popup-arrow"></div>';
  shadow.appendChild(popup);

  // Popup close button handler (attach after popup is in DOM)
  popup.querySelector('#ms-popup-close').addEventListener('click', function(e) {
    e.stopPropagation();
    hidePopup();
    lastInteraction = Date.now();
  });

  // Launcher button
  var launcher = document.createElement('button');
  launcher.className = 'ms-launcher';
  launcher.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5z"/></svg>';
  shadow.appendChild(launcher);

  // Chat window
  var win = document.createElement('div');
  win.className = 'ms-window';
  shadow.appendChild(win);

  var config = null;
  var messages = [];
  var loading = false;
  var popupShown = false;
  var nudgeInterval = null;
  var lastInteraction = Date.now();

  function escapeHtml(s){ return String(s).replace(/[&<>"']/g, function(c){ return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]; }); }

  function getBotName() { return config ? (config.name || 'AI Assistant') : 'AI Assistant'; }

  function getInitial() { return getBotName().charAt(0).toUpperCase(); }

  function showPopup(text, autoHide) {
    if (!config) return;
    var nameEl = shadow.getElementById('ms-popup-name');
    var textEl = shadow.getElementById('ms-popup-text');
    if (nameEl) nameEl.textContent = getBotName();
    if (textEl) textEl.textContent = text;
    popup.classList.add('show');
    popupShown = true;
    if (autoHide) {
      setTimeout(function() {
        if (popupShown && !win.classList.contains('open')) {
          popup.classList.remove('show');
        }
      }, autoHide);
    }
  }

  function hidePopup() {
    popup.classList.remove('show');
    popupShown = false;
  }

  // Proactive greeting messages — cycled through
  function getGreetingMessages() {
    var name = getBotName();
    return [
      'Hi, I am ' + name + '! How can I help you today?',
      'Need help? I am ' + name + ', ask me anything!',
      'Hello! I am ' + name + '. Have any questions?',
      name + ' here! Feel free to chat with me.',
      'Hey there! I am ' + name + '. How can I assist you?'
    ];
  }

  var greetingIndex = 0;
  function showNextGreeting() {
    if (!config) return;
    if (win.classList.contains('open')) return;  // don't show popup if chat is open
    if (Date.now() - lastInteraction < 30000) return;  // don't nudge if user interacted recently
    var greetings = getGreetingMessages();
    showPopup(greetings[greetingIndex % greetings.length], 8000);
    greetingIndex++;
  }

  // Nudge messages for after the first greeting
  function getNudgeMessages() {
    var name = getBotName();
    return [
      'Still have questions? I am ' + name + ' — just click here!',
      'I am ' + name + '. Can I help you find what you need?',
      name + ' is here! Tap to start chatting.',
      'Questions? I am ' + name + ' and I am ready to help!'
    ];
  }

  function render() {
    if (!config) return;
    win.innerHTML = ''
      + '<div class="ms-header" style="background:' + (config.brandColor || '#0B4F4F') + '">'
      + '  <div class="ms-avatar">' + getInitial() + '</div>'
      + '  <div class="ms-header-info">'
      + '    <div class="ms-name">' + escapeHtml(getBotName()) + '</div>'
      + '    <div class="ms-status"><span class="ms-dot"></span> Online · replies instantly</div>'
      + '  </div>'
      + '  <button class="ms-close" id="ms-close-btn"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg></button>'
      + '</div>'
      + '<div class="ms-messages" id="ms-messages"></div>'
      + '<div class="ms-input-area">'
      + '  <input class="ms-input" id="ms-input" placeholder="Type your message..." />'
      + '  <button class="ms-send" id="ms-send" style="background:' + (config.brandColor || '#0B4F4F') + '"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="22" y1="2" x2="11" y2="13"/><polygon points="22 2 15 22 11 13 2 9 22 2"/></svg></button>'
      + '</div>'
      + '<div class="ms-powered">Powered by MindStack AI</div>';
    shadow.getElementById('ms-close-btn').addEventListener('click', function(){ win.classList.remove('open'); lastInteraction = Date.now(); });
    shadow.getElementById('ms-input').addEventListener('keydown', function(e){ if(e.key === 'Enter'){ sendMessage(); } });
    shadow.getElementById('ms-input').addEventListener('focus', function(){ lastInteraction = Date.now(); });
    shadow.getElementById('ms-send').addEventListener('click', sendMessage);
    renderMessages();
  }

  function renderMessages() {
    var box = shadow.getElementById('ms-messages');
    if (!box) return;
    box.innerHTML = '';
    messages.forEach(function(m){
      var div = document.createElement('div');
      div.className = 'ms-msg ' + m.role;
      if (m.greeting) div.className += ' greeting';
      div.innerHTML = '<div class="ms-bubble">' + escapeHtml(m.content) + '</div>';
      box.appendChild(div);
    });
    if (loading) {
      var t = document.createElement('div');
      t.className = 'ms-msg bot';
      t.innerHTML = '<div class="ms-bubble"><div class="ms-typing"><span></span><span></span><span></span></div></div>';
      box.appendChild(t);
    }
    box.scrollTop = box.scrollHeight;
  }

  function addMessage(role, content, isGreeting) {
    messages.push({ role: role, content: content, greeting: isGreeting });
    renderMessages();
  }

  async function sendMessage() {
    var input = shadow.getElementById('ms-input');
    var text = input.value.trim();
    if (!text || loading) return;
    lastInteraction = Date.now();
    hidePopup();
    addMessage('user', text);
    input.value = '';
    loading = true;
    renderMessages();
    try {
      var res = await fetch(API_BASE + '/api/v1/query', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message: text, chatbotId: BOT_ID, sessionId: SESSION_ID, channel: 'widget' })
      });
      if (!res.ok) throw new Error('Server returned ' + res.status);
      var data = await res.json();
      addMessage('assistant', data.response || (config ? config.fallbackMsg : 'Sorry, I could not respond.'));
    } catch(e) {
      addMessage('assistant', 'Connection error. Please try again in a moment.');
    } finally {
      loading = false;
      renderMessages();
    }
  }

  // Load config on page load (don't wait for user click)
  async function loadConfig() {
    try {
      var res = await fetch(API_BASE + '/api/v1/widget/config?chatbot_id=' + BOT_ID);
      if (!res.ok) {
        if (res.status === 404) {
          // Chatbot not found — show error in popup
          showPopup('Chatbot not available. Please check your embed code.', 0);
        }
        return;
      }
      var data = await res.json();
      if (data.chatbot) {
        config = data.chatbot;
        render();
        // Proactive greeting popup immediately (0 delay — show as soon as config loads)
        if (!win.classList.contains('open')) {
          showPopup('Hi, I am ' + getBotName() + '! How can I help you today?', 12000);
        }
        // Start nudge cycle — show periodic popups every 45 seconds
        nudgeInterval = setInterval(function() {
          if (!win.classList.contains('open') && Date.now() - lastInteraction > 45000) {
            var nudges = getNudgeMessages();
            showPopup(nudges[Math.floor(Math.random() * nudges.length)], 8000);
          }
        }, 45000);
      }
    } catch(e) {
      console.error('MindStack widget: failed to load config', e);
      showPopup('Could not connect to AI. Please refresh the page.', 0);
    }
  }

  // Popup click opens chat
  popup.addEventListener('click', function(e) {
    if (e.target.classList.contains('ms-popup-close')) return;
    hidePopup();
    openChat();
  });

  function openChat() {
    win.classList.add('open');
    lastInteraction = Date.now();
    hidePopup();
    if (messages.length === 0 && config) {
      addMessage('assistant', config.welcomeMsg || ('Namaste! I am ' + getBotName() + '. How can I help you today?'), true);
    }
    setTimeout(function() {
      var input = shadow.getElementById('ms-input');
      if (input) input.focus();
    }, 300);
  }

  launcher.addEventListener('click', function(){
    if (win.classList.contains('open')) {
      win.classList.remove('open');
    } else {
      openChat();
    }
  });

  // Start loading config immediately
  loadConfig();
})();`

  return new Response(script, {
    headers: {
      "Content-Type": "application/javascript; charset=utf-8",
      "Cache-Control": "public, max-age=300",
      "Access-Control-Allow-Origin": "*",
    },
  })
}
