package com.ryan.logisticexpress.auth.exceptions;

import com.ryan.logisticexpress.common.exception.BaseException;
import org.springframework.http.HttpStatus;

public class TooManyLoginAttemptsException extends BaseException {

    public TooManyLoginAttemptsException(String message) {
        super(HttpStatus.TOO_MANY_REQUESTS, "TOO_MANY_LOGIN_ATTEMPTS", message);
    }
}
