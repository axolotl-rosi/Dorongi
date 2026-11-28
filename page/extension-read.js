const alertFields = new Set(['MSG_CN', 'RCPTN_RGN_NM', 'EMRG_STEP_NM', 'DST_SE_NM', 'REG_YMD']);
const categories = new Map([['info', '안전안내'], ['exigency', '긴급재난'], ['urgency', '위급재난']]);
const weatherProperties = new Map([
    ['the_lowest_temperature', 'min_temp'], ['the_highest_temperature', 'max_temp'],
    ['humidity', 'humidity'], ['precipitation', 'rain'], ['precipitation_probability', 'rain_p'],
    ['wind_speed', 'windspd'], ['temperature', 'temp'], ['concentration_of_fine_dust', 'pm10'],
]);
const currentWeather = new Set(['get_cur_weather', 'get_cur_wind', 'get_cur_weather_data', 'check_cur_weather', 'check_cur_finddust']);
const dailyWeather = new Set(['get_day_weather', 'get_day_weather_data', 'check_day_weather']);
const hourlyWeather = new Set(['get_time_weather', 'get_time_weather_data', 'check_time_weather']);
const skyNames = [
    '', 'sunny', 'partly_cloudy', 'cloudy', 'rainy', 'snowy', 'sleet', 'rainy',
    'snowy', 'cloudy', 'rainy', 'cloudy', 'rainy', 'rainy', 'snowy', 'sleet',
    'cloudy', 'rainy', 'rainy', 'snowy', 'sleet', 'mostly_cloudy', 'cloudy',
];

function dateKey(now, offset = 0) {
    const date = new Date(now);
    date.setDate(date.getDate() + offset);
    return String(date.getFullYear()) + String(date.getMonth() + 1).padStart(2, '0') + String(date.getDate()).padStart(2, '0');
}

export function createExtensionReader(fetchImpl) {
    const cache = new Map();
    function read(path, now) {
        const hour = Math.floor(now / 3_600_000);
        const previous = cache.get(path);
        if (previous?.hour !== hour) {
            const pending = (async () => {
                const response = await fetchImpl(path, {
                    headers: { Accept: 'application/json' },
                    credentials: 'same-origin',
                    redirect: 'error',
                    signal: AbortSignal.timeout(3000),
                });
                if (!response.ok) throw new Error(`Entry data: HTTP ${response.status}`);
                return response.json();
            })();
            cache.set(path, { hour, pending });
            pending.catch(() => { if (cache.get(path)?.pending === pending) cache.delete(path); });
        }
        return cache.get(path).pending;
    }
    return async (operation, [category, index, field]) => {
        const now = Date.now();
        const forecast = currentWeather.has(operation) ? 'now' : dailyWeather.has(operation) ? 'week' : hourlyWeather.has(operation) ? 'hour' : null;
        if (forecast) {
            const city = forecast === 'week' ? index : category;
            let data;
            try { data = (await read('/api/expansionBlock/weather/' + forecast, now))?.[city]; }
            catch { /* Use the block's default values when Entry data is unavailable. */ }
            const offset = category === 'yesterday' ? -1 : category === 'tomorrow' ? 1
                : Number(/^After_([2-6])_days$/.exec(category)?.[1] ?? 0);
            const hour = Number(index) === 0 ? 3 : Math.floor(Number(index) / 3) * 3;
            const key = forecast === 'now' ? Object.keys(data || {})[0]
                : forecast === 'week' ? dateKey(now, offset) : dateKey(now) + String(hour).padStart(2, '0');
            const row = data?.[key];
            const option = forecast === 'now' ? index : field;
            if (operation === 'get_cur_wind') return row?.winddir ?? 'W';
            if (operation === 'check_cur_finddust') {
                const dust = Number(row?.pm10 ?? 0);
                return Number(option === (dust >= 0 && dust <= 30 ? 'good'
                    : dust >= 31 && dust <= 80 ? 'normal' : dust >= 81 && dust <= 150 ? 'bad' : 'very_bad'));
            }
            if (operation.startsWith('check_')) return Number((skyNames[row?.sky_code ?? 2] || 'sunny') === option);
            if (!operation.endsWith('_data')) return row?.sky ?? '구름조금';
            const property = forecast === 'hour' && option === 'precipitation' ? 'rainAmt'
                : forecast === 'hour' && option === 'precipitation_probability' ? 'rain' : weatherProperties.get(option);
            return property ? row?.[property] ?? 0 : '';
        }
        if (!['count_disaster_alert', 'get_disaster_alert', 'check_disaster_alert'].includes(operation)) return undefined;
        const data = await read('/api/expansionBlock/disasterAlert', now);
        const items = Array.isArray(data?.body) ? data.body : [];
        const name = categories.get(category);
        const filtered = name ? items.filter(item => item?.EMRG_STEP_NM === name) : items;
        if (operation === 'count_disaster_alert') return filtered.length;
        if (operation === 'check_disaster_alert') return filtered.length > 0 ? 1 : 0;
        const value = alertFields.has(field) ? filtered[Number(index) - 1]?.[field] : undefined;
        if (!value) return '';
        return field === 'REG_YMD' ? new Date(value).toLocaleString() : String(value);
    };
}
