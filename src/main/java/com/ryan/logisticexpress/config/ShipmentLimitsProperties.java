package com.ryan.logisticexpress.config;

import com.ryan.logisticexpress.common.exception.BadRequestException;
import lombok.Getter;
import lombok.Setter;
import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.stereotype.Component;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.util.regex.Pattern;

@Component
@ConfigurationProperties(prefix = "app.shipment.limits")
@Getter
@Setter
public class ShipmentLimitsProperties {

    public static final String VN_PHONE_REGEX = "^(0|\\+84)[0-9]{9,10}$";
    public static final Pattern VN_PHONE_PATTERN = Pattern.compile(VN_PHONE_REGEX);

    private int maxWeightGram = 50_000;
    private int maxDimensionCm = 200;
    private BigDecimal maxCodAmount = new BigDecimal("50000000");
    private BigDecimal maxDeclaredValue = new BigDecimal("100000000");

    public void validateWeightAndDimensions(Integer actualWeightGram, Integer lengthCm, Integer widthCm, Integer heightCm) {
        if (actualWeightGram == null || actualWeightGram < 1) {
            throw new BadRequestException("INVALID_WEIGHT", "Cân nặng thực tế phải lớn hơn hoặc bằng 1 gram.");
        }
        if (actualWeightGram > maxWeightGram) {
            throw new BadRequestException(
                    "WEIGHT_LIMIT_EXCEEDED",
                    "Cân nặng thực tế không được vượt quá " + maxWeightGram + " gram."
            );
        }
        validateDimension(lengthCm, "Chiều dài");
        validateDimension(widthCm, "Chiều rộng");
        validateDimension(heightCm, "Chiều cao");
    }

    private void validateDimension(Integer cm, String label) {
        if (cm == null) {
            return;
        }
        if (cm < 1) {
            throw new BadRequestException("INVALID_DIMENSION", label + " phải lớn hơn hoặc bằng 1 cm.");
        }
        if (cm > maxDimensionCm) {
            throw new BadRequestException(
                    "DIMENSION_LIMIT_EXCEEDED",
                    label + " không được vượt quá " + maxDimensionCm + " cm."
            );
        }
    }

    public void validateChargeableWeight(int actualWeightGram, int volumetricWeightGram, int chargeableWeightGram) {
        if (actualWeightGram > maxWeightGram || volumetricWeightGram > maxWeightGram || chargeableWeightGram > maxWeightGram) {
            throw new BadRequestException(
                    "WEIGHT_LIMIT_EXCEEDED",
                    "Cân nặng quy đổi/tính cước (" + chargeableWeightGram + " g) vượt quá giới hạn tối đa " + maxWeightGram + " g."
            );
        }
    }

    public void validateCodAmount(BigDecimal codAmount) {
        if (codAmount == null) {
            return;
        }
        if (codAmount.compareTo(BigDecimal.ZERO) < 0) {
            throw new BadRequestException("INVALID_COD_AMOUNT", "Tiền thu hộ COD không được âm.");
        }
        if (!isWholeVnd(codAmount)) {
            throw new BadRequestException("INVALID_VND_AMOUNT", "Tiền thu hộ COD phải là số nguyên VNĐ.");
        }
        if (codAmount.compareTo(maxCodAmount) > 0) {
            throw new BadRequestException(
                    "COD_LIMIT_EXCEEDED",
                    "Tiền thu hộ COD không được vượt quá " + maxCodAmount.toPlainString() + " đ."
            );
        }
    }

    public void validateDeclaredValue(BigDecimal declaredValue) {
        if (declaredValue == null) {
            return;
        }
        if (declaredValue.compareTo(BigDecimal.ZERO) < 0) {
            throw new BadRequestException("INVALID_DECLARED_VALUE", "Giá trị khai báo không được âm.");
        }
        if (!isWholeVnd(declaredValue)) {
            throw new BadRequestException("INVALID_VND_AMOUNT", "Giá trị khai báo phải là số nguyên VNĐ.");
        }
        if (declaredValue.compareTo(maxDeclaredValue) > 0) {
            throw new BadRequestException(
                    "DECLARED_VALUE_LIMIT_EXCEEDED",
                    "Giá trị khai báo không được vượt quá " + maxDeclaredValue.toPlainString() + " đ."
            );
        }
    }

    public void validateVnPhone(String phone, String fieldLabel) {
        if (phone == null || phone.isBlank() || !VN_PHONE_PATTERN.matcher(phone.trim()).matches()) {
            throw new BadRequestException(
                    "INVALID_PHONE",
                    fieldLabel + " không hợp lệ (chấp nhận định dạng 0xxxxxxxxx hoặc +84xxxxxxxxx)."
            );
        }
    }

    public static boolean isWholeVnd(BigDecimal amount) {
        return amount.stripTrailingZeros().scale() <= 0;
    }

    public static BigDecimal toNormalizedVnd(BigDecimal amount) {
        if (amount == null) {
            return BigDecimal.ZERO.setScale(2, RoundingMode.UNNECESSARY);
        }
        return amount.setScale(0, RoundingMode.UNNECESSARY).setScale(2, RoundingMode.UNNECESSARY);
    }
}
