(function (root, factory) {
    'use strict';
    const api = factory();
    if (typeof module === 'object' && module.exports) {
        module.exports = api;
    }
    if (root) {
        root.ShipmentFormValidation = api;
    }
})(typeof window !== 'undefined' ? window : globalThis, function () {
    'use strict';

    const DEFAULT_LIMITS = {
        maxWeightGram: 50000,
        maxDimensionCm: 200,
        maxCodAmount: 50000000,
        maxDeclaredValue: 100000000
    };

    const VN_PHONE_REGEX = /^(0|\+84)[0-9]{9,10}$/;

    function formatInt(n) {
        try {
            return new Intl.NumberFormat('vi-VN').format(Number(n));
        } catch (_) {
            return String(n);
        }
    }

    function readLimits(el) {
        if (!el || typeof el.getAttribute !== 'function') {
            return Object.assign({}, DEFAULT_LIMITS);
        }
        const read = function (attr, fallback) {
            const raw = el.getAttribute(attr);
            if (raw == null || raw === '') return fallback;
            const parsed = Number(raw);
            return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
        };
        return {
            maxWeightGram: read('data-max-weight', DEFAULT_LIMITS.maxWeightGram),
            maxDimensionCm: read('data-max-dimension', DEFAULT_LIMITS.maxDimensionCm),
            maxCodAmount: read('data-max-cod', DEFAULT_LIMITS.maxCodAmount),
            maxDeclaredValue: read('data-max-declared', DEFAULT_LIMITS.maxDeclaredValue)
        };
    }

    function parseStrictInteger(raw) {
        const trimmed = raw == null ? '' : String(raw).trim();
        if (trimmed === '') {
            return { empty: true, valid: true, value: null };
        }
        if (!/^-?\d+$/.test(trimmed)) {
            return { empty: false, valid: false, value: null, reason: 'NOT_INTEGER' };
        }
        const num = Number(trimmed);
        if (!Number.isSafeInteger(num)) {
            return { empty: false, valid: false, value: null, reason: 'OUT_OF_RANGE' };
        }
        return { empty: false, valid: true, value: num };
    }

    function validateDimension(raw, label, maxDim) {
        const parsed = parseStrictInteger(raw);
        if (parsed.empty) return { valid: true, value: null, error: null };
        if (!parsed.valid) return { valid: false, value: null, error: label + ' phải là số nguyên (cm).' };
        if (parsed.value < 1) return { valid: false, value: null, error: label + ' phải tối thiểu 1 cm.' };
        if (parsed.value > maxDim) {
            return { valid: false, value: null, error: label + ' không được vượt quá ' + formatInt(maxDim) + ' cm.' };
        }
        return { valid: true, value: parsed.value, error: null };
    }

    function validateMoney(raw, label, maxAmount) {
        const parsed = parseStrictInteger(raw);
        if (parsed.empty) return { valid: true, value: 0, error: null };
        if (!parsed.valid) return { valid: false, value: null, error: label + ' phải là số nguyên VNĐ.' };
        if (parsed.value < 0) return { valid: false, value: null, error: label + ' không được âm.' };
        if (parsed.value > maxAmount) {
            return { valid: false, value: null, error: label + ' không được vượt quá ' + formatInt(maxAmount) + ' đ.' };
        }
        return { valid: true, value: parsed.value, error: null };
    }

    function validatePackageFields(input) {
        const opts = input || {};
        const limits = opts.limits || DEFAULT_LIMITS;
        const divisor = Number(opts.divisor) > 0 ? Number(opts.divisor) : 6000;
        const requireWeight = opts.requireWeight !== false;

        const errors = {};
        let actualWeightGram = null;

        const wParsed = parseStrictInteger(opts.weightRaw);
        if (wParsed.empty) {
            if (requireWeight) {
                errors.weight = 'Vui lòng nhập cân nặng thực tế (tối thiểu 1 g).';
            }
        } else if (!wParsed.valid) {
            errors.weight = 'Cân nặng thực tế phải là số nguyên (gram).';
        } else if (wParsed.value < 1) {
            errors.weight = 'Cân nặng thực tế phải tối thiểu 1 gram.';
        } else if (wParsed.value > limits.maxWeightGram) {
            errors.weight = 'Cân nặng thực tế không được vượt quá ' + formatInt(limits.maxWeightGram) + ' g.';
        } else {
            actualWeightGram = wParsed.value;
        }

        const lenRes = validateDimension(opts.lengthRaw, 'Chiều dài', limits.maxDimensionCm);
        const widRes = validateDimension(opts.widthRaw, 'Chiều rộng', limits.maxDimensionCm);
        const heiRes = validateDimension(opts.heightRaw, 'Chiều cao', limits.maxDimensionCm);
        if (!lenRes.valid) errors.length = lenRes.error;
        if (!widRes.valid) errors.width = widRes.error;
        if (!heiRes.valid) errors.height = heiRes.error;

        let volumetricWeightGram = 0;
        if (lenRes.valid && widRes.valid && heiRes.valid && lenRes.value && widRes.value && heiRes.value) {
            volumetricWeightGram = Math.ceil((lenRes.value * widRes.value * heiRes.value * 1000) / divisor);
            if (volumetricWeightGram > limits.maxWeightGram && !errors.length && !errors.width && !errors.height) {
                const msg = 'Cân nặng quy đổi (' + formatInt(volumetricWeightGram) + ' g) vượt quá giới hạn tối đa ' + formatInt(limits.maxWeightGram) + ' g.';
                errors.length = msg;
                if (!errors.weight) {
                    errors.weight = msg;
                }
            }
        }

        const codRes = validateMoney(opts.codRaw, 'Tiền thu hộ COD', limits.maxCodAmount);
        if (!codRes.valid) errors.cod = codRes.error;

        const declRes = validateMoney(opts.declaredRaw, 'Giá trị khai báo', limits.maxDeclaredValue);
        if (!declRes.valid) errors.declared = declRes.error;

        const chargeableWeightGram = actualWeightGram != null
            ? Math.max(actualWeightGram, volumetricWeightGram)
            : volumetricWeightGram;

        return {
            valid: Object.keys(errors).length === 0,
            values: {
                actualWeightGram: actualWeightGram,
                lengthCm: lenRes.value,
                widthCm: widRes.value,
                heightCm: heiRes.value,
                volumetricWeightGram: volumetricWeightGram,
                chargeableWeightGram: chargeableWeightGram,
                codAmount: codRes.value,
                declaredValue: declRes.value
            },
            errors: errors
        };
    }

    function validateVnPhone(raw) {
        const cleaned = raw == null ? '' : String(raw).replace(/\s+/g, '');
        return VN_PHONE_REGEX.test(cleaned);
    }

    function todayVnDate() {
        return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Ho_Chi_Minh' }).format(new Date());
    }

    function validateDeliveryDate(raw) {
        const trimmed = raw == null ? '' : String(raw).trim();
        if (!trimmed) return { valid: true, value: null, error: null };
        if (!/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
            return { valid: false, value: null, error: 'Ngày hẹn giao hàng không hợp lệ.' };
        }
        if (trimmed < todayVnDate()) {
            return { valid: false, value: null, error: 'Ngày hẹn giao hàng không được nhỏ hơn ngày hiện tại.' };
        }
        return { valid: true, value: trimmed, error: null };
    }

    function validateTimeWindow(fromRaw, toRaw) {
        const fromParsed = parseStrictInteger(fromRaw);
        const toParsed = parseStrictInteger(toRaw);
        if (fromParsed.empty && toParsed.empty) {
            return { valid: true, start: null, end: null, error: null };
        }
        if (fromParsed.empty || toParsed.empty) {
            return { valid: false, start: null, end: null, error: 'Vui lòng chọn cả giờ bắt đầu và giờ kết thúc.' };
        }
        if (!fromParsed.valid || !toParsed.valid) {
            return { valid: false, start: null, end: null, error: 'Khung giờ giao hàng không hợp lệ.' };
        }
        if (fromParsed.value < 0 || toParsed.value > 1439 || fromParsed.value >= toParsed.value) {
            return { valid: false, start: null, end: null, error: 'Khung giờ giao phải nằm trong 00:00–23:59 và giờ bắt đầu < giờ kết thúc.' };
        }
        return { valid: true, start: fromParsed.value, end: toParsed.value, error: null };
    }

    function clearFieldError(inputEl) {
        if (!inputEl || typeof document === 'undefined') return;
        inputEl.classList.remove('is-invalid');
        inputEl.removeAttribute('aria-invalid');
        const key = inputEl.id || '';
        if (!key) return;
        const container = inputEl.parentElement;
        if (!container) return;
        const existing = container.querySelector('[data-field-error-for="' + key + '"]');
        if (existing) existing.remove();
    }

    function setFieldError(inputEl, message) {
        if (!inputEl || typeof document === 'undefined') return;
        if (!message) {
            clearFieldError(inputEl);
            return;
        }
        inputEl.classList.add('is-invalid');
        inputEl.setAttribute('aria-invalid', 'true');
        const key = inputEl.id || '';
        const container = inputEl.parentElement;
        if (!container || !key) return;
        let errEl = container.querySelector('[data-field-error-for="' + key + '"]');
        if (!errEl) {
            errEl = document.createElement('div');
            errEl.className = 'invalid-feedback d-block le-field-error';
            errEl.setAttribute('data-field-error-for', key);
            errEl.setAttribute('role', 'alert');
            container.appendChild(errEl);
        }
        errEl.textContent = message;
    }

    function clearFormFieldErrors(rootEl) {
        if (!rootEl) return;
        rootEl.querySelectorAll('.le-field-error').forEach(function (el) { el.remove(); });
        rootEl.querySelectorAll('.is-invalid[aria-invalid="true"]').forEach(function (el) {
            el.classList.remove('is-invalid');
            el.removeAttribute('aria-invalid');
        });
    }

    return {
        DEFAULT_LIMITS: DEFAULT_LIMITS,
        VN_PHONE_REGEX: VN_PHONE_REGEX,
        readLimits: readLimits,
        parseStrictInteger: parseStrictInteger,
        validatePackageFields: validatePackageFields,
        validateVnPhone: validateVnPhone,
        todayVnDate: todayVnDate,
        validateDeliveryDate: validateDeliveryDate,
        validateTimeWindow: validateTimeWindow,
        setFieldError: setFieldError,
        clearFieldError: clearFieldError,
        clearFormFieldErrors: clearFormFieldErrors
    };
});
