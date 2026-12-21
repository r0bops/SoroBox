//! Fast deterministic cdylib fixture for trusted build tests. Not a Soroban contract.
#![no_std]

use core::panic::PanicInfo;

#[panic_handler]
fn panic(_info: &PanicInfo) -> ! {
    loop {}
}

#[no_mangle]
pub extern "C" fn sorobox_fixture_add(a: i32, b: i32) -> i32 {
    a.wrapping_add(b)
}
