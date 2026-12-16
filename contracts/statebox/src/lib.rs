#![no_std]

//! Minimal state fixture for the SoroBox Checkpoint 1 isolation probe.
//!
//! The contract intentionally has no constructor. A fresh deployment starts
//! with `get() == 0`. `set` and `add` are ordinary state-changing calls, so
//! they exercise the same upload/deploy/simulate/apply path used later by the
//! Reflector and Trustless Work collections.

use soroban_sdk::{contract, contractimpl, symbol_short, Env};

const VALUE: soroban_sdk::Symbol = symbol_short!("value");

#[contract]
pub struct StateBox;

#[contractimpl]
impl StateBox {
    pub fn get(env: Env) -> u64 {
        env.storage().instance().get(&VALUE).unwrap_or(0)
    }

    pub fn set(env: Env, value: u64) {
        env.storage().instance().set(&VALUE, &value);
    }

    pub fn add(env: Env, delta: u64) -> u64 {
        let next = Self::get(env.clone()) + delta;
        env.storage().instance().set(&VALUE, &next);
        next
    }
}
