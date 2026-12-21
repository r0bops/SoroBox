#![no_std]

//! Boundary fixture for the private worker. Both keys are written by WASM.
//! Extending a key leaves its value unchanged, exercising TTL-only changes.
use soroban_sdk::{contract, contractimpl, symbol_short, Env};

#[contract]
pub struct Lifetimes;

#[contractimpl]
impl Lifetimes {
    pub fn put(env: Env, value: u32) {
        let key = symbol_short!("balance");
        env.storage().temporary().set(&key, &value);
        env.storage().persistent().set(&key, &value);
    }

    pub fn temporary(env: Env) -> u32 {
        env.storage()
            .temporary()
            .get(&symbol_short!("balance"))
            .unwrap_or(0)
    }

    pub fn persistent(env: Env) -> u32 {
        env.storage()
            .persistent()
            .get(&symbol_short!("balance"))
            .unwrap_or(0)
    }

    pub fn extend(env: Env, ledgers: u32) {
        env.storage()
            .temporary()
            .extend_ttl(&symbol_short!("balance"), ledgers, ledgers);
    }

    pub fn height(env: Env) -> u32 {
        env.ledger().sequence()
    }
}
