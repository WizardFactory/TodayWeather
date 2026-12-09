/**
 * Created by Peter on 2015. 7. 19..
 */
'use strict';

var legacyKeyNames = ['DATA_GO_KR_NORMAL_KEY', 'DATA_GO_KR_TEST_NORMAL_KEY',
    'DATA_GO_KR_CERT_KEY', 'DATA_GO_KR_TEST_CERT_KEY'].filter(function (name) {
    return Object.prototype.hasOwnProperty.call(process.env, name);
});
if (legacyKeyNames.length) {
    console.warn('Ignored legacy data.go.kr settings: ' + legacyKeyNames.join(', ') +
        '; configure DONGNAE_SECRET_KEYS instead.');
}

module.exports = {
    ipAddress: (process.env.OPENSHIFT_NODEJS_IP || '127.0.0.1'),
    port: (process.env.OPENSHIFT_NODEJS_PORT || process.env.PORT || '3000'),
    mode: (process.env.SERVER_MODE || 'local'), //local, gather, service, push, scrape
    history: {
        enabled: process.env.ASOS_HISTORY_ENABLED === 'true',
        readEnabled: process.env.ASOS_HISTORY_READ_ENABLED === 'true',
        key: process.env.ASOS_HISTORY_SERVICE_KEY,
        stations: (process.env.ASOS_HISTORY_STATIONS || '').split(',').map(function(id) { return id.trim(); }).filter(Boolean)
    },
    db: {
        version: (process.env.DB_DATA_VERSION || '1.0'),
        path: (process.env.MONGOLAB_MONGODB_URL || 'mongodb://localhost/'),
        database: (process.env.MONGOLAB_MONGODB_DATABASE || 'test')
    },
    // Overseas weather (Visual Crossing, #2585). 0 = no daily record budget.
    vc: {
        dailyRecordLimit: Number(process.env.VC_DAILY_RECORD_LIMIT) || 0
    },
    keyString: {
        aws_access_key:(process.env.AWS_ACCESS_KEY || 'You have to set key of AWS'),
        aws_secret_key:(process.env.AWS_SECRET_KEY || 'You have to set key of AWS'),
        owm_keys : [{
            key: (process.env.OWM_SECRET_KEY || 'You have to set key of Open weather map')
        }],
        wu_keys : [{
            id: (process.env.WU_SECRET_ID || 'You have to set id of weather unlock'),
            key: (process.env.WU_SECRET_KEY || 'You have to set key of weather unlock')
        }],
        dsf_keys : [{
            key: (process.env.DSF_SECRET_KEY || 'You have to set key of Dark Sky')
        }],
        // Visual Crossing Timeline API key for overseas weather (#2585).
        vc_key: (process.env.VC_SECRET_KEY || ''),
        aw_keys : [{
            key : (process.env.AW_SECRET_KEY || 'You have to set key of AW')
        }],
        fc_keys : [{
            key : (process.env.FC_SECRET_KEY || 'You have to set key of FC')
        }],
        aqi_keys : [{
            key: (process.env.WAQI_SECRET_KEY || 'You have to set key of WAQI')
        }],
        daum_keys : (process.env.DAUM_SECRET_KEYS || '["set string of array of daum keys","key1", "key2"]'),
        dongnae_forecast_keys: (process.env.DONGNAE_SECRET_KEYS || '[]'),
        airkorea_keys : (process.env.AIRKOREA_SECRET_KEYS || '["key1", "key2"]'),
        google_key : (process.env.GOOGLE_SECRET_KEY || 'You have to set googe api key'),
        kakao_keys : (process.env.KAKAO_SECRET_KEYS || '[]')
    },
    logToken: {
        gather: (process.env.LOGENTRIES_GATHER_TOKEN||'Your Logentries key'),
        service: (process.env.LOGENTRIES_SERVICE_TOKEN||'Your Logentries key')
    },
    aws:{
        distribution_id:(process.env.AWS_DISTRIBUTION_ID || 'You need to set the distributionid of CloudFront'),
        region: (process.env.AWS_REGION || 'us-east-1'),
        cloudfront_api_version:(process.env.AWS_CLOUDFRONT_API_VERSION || 'latest')
    },
    push: {
        gcmAccessKey: (process.env.GCM_ACCESS_KEY || 'Your gcm access key')
    },
    url: {
        requester: ('http://'+(process.env.OPENSHIFT_NODEJS_IP || '127.0.0.1')+':'+(process.env.OPENSHIFT_NODEJS_PORT || process.env.PORT || '3000')+'/'),
        weather: ('http://'+(process.env.OPENSHIFT_NODEJS_IP || '127.0.0.1')+':'+(process.env.OPENSHIFT_NODEJS_PORT || process.env.PORT || '3000')+'/')
    },
    serviceServer: {
        url: (process.env.SERVICE_SERVER || 'http://localhost'),
        version:  (process.env.SERVICE_VERSION || 'v000901')
    },
    apiServer: {
        url: (process.env.API_SERVER || 'http://localhost')
    },
    image:{
        airkorea_korea_image:{
            coordi: {
                top_lat: (process.env.AIRKOREA_KOREA_IMAGE_COORDI_TOP_LAT || '39.4289'),
                bottom_lat: (process.env.AIRKOREA_KOREA_IMAGE_COORDI_BOTTOM_LAT || '32.6479'),
                left_lon: (process.env.AIRKOREA_KOREA_IMAGE_COORDI_LEFT_LON || '124.0217'),
                right_lon: (process.env.AIRKOREA_KOREA_IMAGE_COORDI_RIGHT_LON || '131.1222')
            },
            size: {
                width: (process.env.AIRKOREA_KOREA_IMAGE_SIZE_WIDTH || '608'),
                height: (process.env.AIRKOREA_KOREA_IMAGE_SIZE_HEIGHT || '772')
            },
            pixel_pos: {
                left: (process.env.AIRKOREA_KOREA_IMAGE_MAP_LEFT || '11'),
                right: (process.env.AIRKOREA_KOREA_IMAGE_MAP_RIGHT || '597'),
                top: (process.env.AIRKOREA_KOREA_IMAGE_MAP_TOP || '42'),
                bottom: (process.env.AIRKOREA_KOREA_IMAGE_MAP_BOTTOM || '761')
            },
            explicitOverrides: {
                size: Boolean(process.env.AIRKOREA_KOREA_IMAGE_SIZE_WIDTH || process.env.AIRKOREA_KOREA_IMAGE_SIZE_HEIGHT),
                pixel_pos: Boolean(process.env.AIRKOREA_KOREA_IMAGE_MAP_LEFT ||
                    process.env.AIRKOREA_KOREA_IMAGE_MAP_RIGHT ||
                    process.env.AIRKOREA_KOREA_IMAGE_MAP_TOP ||
                    process.env.AIRKOREA_KOREA_IMAGE_MAP_BOTTOM),
                coordi: Boolean(process.env.AIRKOREA_KOREA_IMAGE_COORDI_TOP_LAT ||
                    process.env.AIRKOREA_KOREA_IMAGE_COORDI_BOTTOM_LAT ||
                    process.env.AIRKOREA_KOREA_IMAGE_COORDI_LEFT_LON ||
                    process.env.AIRKOREA_KOREA_IMAGE_COORDI_RIGHT_LON)
            },
            llm: {
                autoCalibrate: (process.env.AIRKOREA_LLM_AUTO_CALIBRATE !== undefined
                    ? process.env.AIRKOREA_LLM_AUTO_CALIBRATE
                    : 'auto'),
                providers: (process.env.AIRKOREA_LLM_PROVIDERS || 'gemini,openai,anthropic'),
                cachePath: (process.env.AIRKOREA_LAYOUT_CACHE_PATH || ''),
                timeoutMs: Number(process.env.AIRKOREA_LLM_TIMEOUT_MS || 60000),
                cooldownMs: Number(process.env.AIRKOREA_LLM_COOLDOWN_MS || 1800000),
                models: {
                    gemini: (process.env.AIRKOREA_LLM_GEMINI_MODEL || 'gemini-4-neon'),
                    openai: (process.env.AIRKOREA_LLM_OPENAI_MODEL || 'gpt-6.2-astra'),
                    anthropic: (process.env.AIRKOREA_LLM_ANTHROPIC_MODEL || 'claude-fable-5-2')
                },
                geminiThinkingBudget: (process.env.AIRKOREA_LLM_GEMINI_THINKING_BUDGET !== undefined &&
                    process.env.AIRKOREA_LLM_GEMINI_THINKING_BUDGET !== '')
                    ? Number(process.env.AIRKOREA_LLM_GEMINI_THINKING_BUDGET)
                    : 512
            },
            s3: {
                bucket: (process.env.AIRKOREA_LAYOUT_S3_BUCKET || ''),
                prefix: (process.env.AIRKOREA_LAYOUT_S3_PREFIX || 'airkorea-layouts/v1'),
                region: (process.env.AIRKOREA_LAYOUT_S3_REGION || process.env.AWS_REGION || 'ap-northeast-2'),
                cacheTtlMs: Number(process.env.AIRKOREA_LAYOUT_S3_CACHE_TTL_MS || 300000),
                timeoutMs: Number(process.env.AIRKOREA_LAYOUT_S3_TIMEOUT_MS || 5000)
            }
        },
        kaq_korea_image:{
            coordi: {
                top_lat: (process.env.KAQ_KOREA_IMAGE_COORDI_TOP_LAT || '0'),
                bottom_lat: (process.env.KAQ_KOREA_IMAGE_COORDI_BOTTOM_LAT || '00'),
                left_lon: (process.env.KAQ_KOREA_IMAGE_COORDI_LEFT_LON || '0'),
                right_lon: (process.env.KAQ_KOREA_IMAGE_COORDI_RIGHT_LON || '0')
            },
            size: {
                width: (process.env.KAQ_KOREA_IMAGE_SIZE_WIDTH || '0'),
                height: (process.env.KAQ_KOREA_IMAGE_SIZE_HEIGHT || '0')
            },
            pixel_pos: {
                left: (process.env.KAQ_KOREA_IMAGE_MAP_LEFT || '0'),
                right: (process.env.KAQ_KOREA_IMAGE_MAP_RIGHT || '0'),
                top: (process.env.KAQ_KOREA_IMAGE_MAP_TOP || '0'),
                bottom: (process.env.KAQ_KOREA_IMAGE_MAP_BOTTOM || '0')
            },
            region: (process.env.KAQ_KOREA_IMAGE_MAP_REGION || ''),
            bucketName: (process.env.KAQ_KOREA_IMAGE_MAP_BUCKET_NAME || ''),
        }
    }
};
