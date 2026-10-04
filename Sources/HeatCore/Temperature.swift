/// Wet bulb globe temperature (WBGT) helpers.
///
/// Korean units read the 온도지수 in °C. TB MED 507 publishes its table and
/// clothing adjustments in °F, so the core works in °F and converts at the edges.
public enum WBGT {
    public static func fahrenheit(fromCelsius c: Double) -> Double {
        c * 9.0 / 5.0 + 32.0
    }

    public static func celsius(fromFahrenheit f: Double) -> Double {
        (f - 32.0) * 5.0 / 9.0
    }

    /// Converts a temperature *difference* (not a reading) from °F to °C.
    public static func celsiusDelta(fromFahrenheitDelta df: Double) -> Double {
        df * 5.0 / 9.0
    }
}

public enum Volume {
    public static let litersPerQuart = 0.946352946

    public static func liters(fromQuarts qt: Double) -> Double {
        qt * litersPerQuart
    }
}
