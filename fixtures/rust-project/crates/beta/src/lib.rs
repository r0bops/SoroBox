//! Second cdylib fixture crate that depends on the first.
#![no_std]

use core::panic::PanicInfo;

#[panic_handler]
fn panic(_info: &PanicInfo) -> ! {
    loop {}
}

#[no_mangle]
pub extern "C" fn sorobox_fixture_mul(a: i32, b: i32) -> i32 {
    a.wrapping_mul(b)
}
