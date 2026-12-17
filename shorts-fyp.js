// ==========================================
// STATE & STORAGE KEYS
// ==========================================
const STORAGE_KEYS = {
  API_KEY: 'yt_shorts_api_key',
  INTERESTS: 'yt_shorts_interest_scores',
  LAST_DECAY: 'yt_shorts_last_decay',
  FYP_CACHE: 'yt_shorts_fyp_cache'
};

let currentFeed = [];
let currentIndex = -1;
let watchStartTime = null;
let activeTopic = 'trending';

// ==========================================
// INITIALIZATION
// ==========================================
window.addEventListener('DOMContentLoaded', () => {
  applyDailyScoreDecay();
  renderInterestPills();

  const key = getApiKey();
  if (!key) {
    openApiModal();
    showStatus('Add your YouTube Data API v3 key to start fetching Shorts.');
  } else {
    loadForYouFeed(false);
  }
});

function getApiKey() {
  return localStorage.getItem(STORAGE_KEYS.API_KEY) || '';
}

function openApiModal() {
  document.getElementById('apiKeyInput').value = getApiKey();
  document.getElementById('apiModal').classList.add('open');
}

function closeApiModal() {
  document.getElementById('apiModal').classList.remove('open');
}

function saveApiKey() {
  const val = document.getElementById('apiKeyInput').value.trim();
  if (!val) return;
  localStorage.setItem(STORAGE_KEYS.API_KEY, val);
  closeApiModal();
  loadForYouFeed(true);
}

// ==========================================
// RECOMMENDATION ALGORITHM ENGINE
// ==========================================
function getInterestProfile() {
  try {
    return JSON.parse(localStorage.getItem(STORAGE_KEYS.INTERESTS)) || {};
  } catch {
    return {};
  }
}

function saveInterestProfile(profile) {
  localStorage.setItem(STORAGE_KEYS.INTERESTS, JSON.stringify(profile));
  renderInterestPills();
}

// Add or subtract points for a keyword
function updateInterestScore(topic, delta) {
  const clean = topic.toLowerCase().replace(/#shorts/g, '').trim();
  if (!clean || clean === 'trending') return;

  const profile = getInterestProfile();
  profile[clean] = Math.max(0, Number(((profile[clean] || 0) + delta).toFixed(2)));
  if (profile[clean] === 0) delete profile[clean];

  saveInterestProfile(profile);
}

// Decay old interests by 10% every 24 hours so the FYP stays fresh
function applyDailyScoreDecay() {
  const now = Date.now();
  const lastDecay = Number(localStorage.getItem(STORAGE_KEYS.LAST_DECAY) || 0);
  const oneDay = 24 * 60 * 60 * 1000;

  if (now - lastDecay > oneDay) {
    const profile = getInterestProfile();
    for (const key in profile) {
      profile[key] = Number((profile[key] * 0.9).toFixed(2));
      if (profile[key] < 0.5) delete profile[key];
    }
    saveInterestProfile(profile);
    localStorage.setItem(STORAGE_KEYS.LAST_DECAY, String(now));
  }
}

function getTopTopics(limit = 3) {
  const profile = getInterestProfile();
  return Object.entries(profile)
    .sort((a, b) => b[1] - a[1])
    .slice(0, limit)
    .map(entry => entry[0]);
}

function resetAlgorithm() {
  localStorage.removeItem(STORAGE_KEYS.INTERESTS);
  sessionStorage.removeItem(STORAGE_KEYS.FYP_CACHE);
  renderInterestPills();
  loadForYouFeed(true);
}

function renderInterestPills() {
  const container = document.getElementById('interestPills');
  const entries = Object.entries(getInterestProfile())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 5);

  if (!entries.length) {
    container.innerHTML = '<span class="pill">No search history yet</span>';
    return;
  }

  container.innerHTML = entries
    .map(([topic, score]) => `<span class="pill"><strong>${escapeHtml(topic)}</strong> ${score}pts</span>`)
    .join('');
}

// ==========================================
// YOUTUBE DATA API (SHORTS ONLY)
// ==========================================
async function fetchShortsByTopic(topic, maxResults = 6) {
  const apiKey = getApiKey();
  if (!apiKey) {
    openApiModal();
    return [];
  }

  // Enforce Shorts-only results using videoDuration=short + #shorts query tag
  const q = encodeURIComponent(`${topic} #shorts`);
  const url = `https://www.googleapis.com/youtube/v3/search?part=snippet&type=video&videoDuration=short&videoEmbeddable=true&maxResults=${maxResults}&q=${q}&key=${apiKey}`;

  const res = await fetch(url);
  const data = await res.json();

  if (data.error) {
    throw new Error(data.error.message || 'YouTube API Error');
  }

  return (data.items || [])
    .filter(item => item.id && item.id.videoId)
    .map(item => ({
      videoId: item.id.videoId,
      title: item.snippet.title,
      channel: item.snippet.channelTitle,
      thumbnail: item.snippet.thumbnails.high?.url || item.snippet.thumbnails.medium?.url,
      matchedTopic: topic
    }));
}

// ==========================================
// SEARCH & FOR YOU FEED HANDLERS
// ==========================================
async function handleSearch(event) {
  event.preventDefault();
  const input = document.getElementById('searchInput');
  const query = input.value.trim();
  if (!query) return;

  // Searching boosts topic by +2.5 points
  updateInterestScore(query, 2.5);
  sessionStorage.removeItem(STORAGE_KEYS.FYP_CACHE);

  document.getElementById('feedHeading').textContent = `Shorts: "${query}"`;
  showStatus('Searching Shorts...');

  try {
    const results = await fetchShortsByTopic(query, 12);
    currentFeed = deduplicateVideos(results);
    renderFeedGrid();
  } catch (err) {
    showStatus(`Error: ${err.message}`);
  }
}

async function loadForYouFeed(forceRefresh = false) {
  const
